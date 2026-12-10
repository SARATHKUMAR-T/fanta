//! The floating companion (a small transparent always-on-top window with the
//! character) and the chat panel that opens beside it.

use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
    WindowEvent,
};

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use crate::{db, AppState};

pub const COMPANION: &str = "companion";
pub const PANEL: &str = "panel";

/// Logical sizes. The companion grows upward when it shows a speech bubble.
const COMPANION_SIZE: (f64, f64) = (130.0, 156.0);
/// The size `companion_pos` was saved for, before sizes were recorded with it.
const OLD_COMPANION_SIZE: (f64, f64) = (170.0, 200.0);
/// The companion size (logical "w,h") that the saved spot belongs to.
const POS_SIZE_KEY: &str = "companion_pos_size";
const COMPANION_BUBBLE_SIZE: (f64, f64) = (320.0, 410.0);
const PANEL_SIZE: (f64, f64) = (420.0, 660.0);
const MARGIN: i32 = 24;
const POS_KEY: &str = "companion_pos";

/// Stealth mode: Fanta is just an icon in the top-right corner of the screen,
/// and the panel hangs below it like a dropdown notepad.
const STEALTH_ICON: f64 = 56.0;
/// The window when the icon shows a "peek" (a bubble) below itself.
const STEALTH_PEEK_SIZE: (f64, f64) = (340.0, 360.0);
/// The notepad-sized panel under the icon.
const STEALTH_PANEL_SIZE: (f64, f64) = (380.0, 580.0);
/// Gap between the icon and the screen's right edge, and between the icon and the panel.
const STEALTH_INSET: i32 = 12;
/// How far below the top of the usable area the icon sits: clear of a maximized
/// browser's tab strip, toolbar and bookmarks bar, whose buttons live in that corner.
const STEALTH_TOP: f64 = 124.0;
const STEALTH_GAP: i32 = 6;
pub const STEALTH_KEY: &str = "stealth";

/// Whether the panel fills the screen instead of sitting beside Fanta.
static EXPANDED: AtomicBool = AtomicBool::new(false);
static STEALTH: AtomicBool = AtomicBool::new(false);

pub fn stealth() -> bool {
    STEALTH.load(Ordering::Relaxed)
}

/// Where Fanta stands and how her window is laid out around her.
///
/// Her spot (`anchor`, her feet) changes only when the user drags her, and it is
/// read from the window once the drag is over. Window-move events are never used
/// for it: they arrive while our own resizes are still being applied, paired with
/// the wrong size, and each bubble then left her a little further from where she
/// was put. While a drag is on, bubble resizes wait until it's done.
struct Geometry {
    /// Her feet, in physical screen pixels.
    anchor: Option<(i32, i32)>,
    /// The window rect we last asked for: x, y, w, h (physical).
    rect: Option<(i32, i32, i32, i32)>,
    /// Where her feet are inside that window (physical).
    feet: (i32, i32),
    /// Whether the bubble sits below her (no room above).
    below: bool,
    /// Whether a bubble is wanted.
    bubble: bool,
    /// The user is dragging her.
    dragging: bool,
}
static GEOMETRY: Mutex<Geometry> =
    Mutex::new(Geometry { anchor: None, rect: None, feet: (0, 0), below: false, bubble: false, dragging: false });

/// Where Fanta stands inside her window, for the companion view (logical pixels).
#[derive(Clone, Copy, serde::Serialize)]
pub struct CompanionLayout {
    /// Her feet, from the window's top-left.
    pub x: f64,
    pub y: f64,
    /// How far right of the window's centre she stands.
    pub dx: f64,
    /// The bubble goes below her: there is no room above.
    pub below: bool,
    /// Stealth mode: the window is the corner icon (plus a peek below it).
    pub stealth: bool,
}

fn layout_of(g: &Geometry, scale: f64) -> CompanionLayout {
    let w = g.rect.map(|r| r.2).unwrap_or(g.feet.0 * 2);
    CompanionLayout {
        x: g.feet.0 as f64 / scale,
        y: g.feet.1 as f64 / scale,
        dx: (g.feet.0 - w / 2) as f64 / scale,
        below: g.below,
        stealth: stealth(),
    }
}

/// The window's real position and size, straight from the X server (physical).
fn live_rect(c: &WebviewWindow) -> Option<(i32, i32, i32, i32)> {
    #[cfg(target_os = "linux")]
    {
        use gtk::prelude::*;
        let r = on_main(c, |w| {
            let gdk = w.gtk_window().ok()?.window()?;
            let s = gdk.scale_factor();
            let (_, x, y) = gdk.origin();
            Some((x * s, y * s, gdk.width() * s, gdk.height() * s))
        });
        if let Some(Some(r)) = r {
            return Some(r);
        }
    }
    let (p, s) = (c.outer_position().ok()?, c.outer_size().ok()?);
    Some((p.x, p.y, s.width as i32, s.height as i32))
}

/// Whether the left mouse button is held (Linux; elsewhere assumes released).
fn button_held(c: &WebviewWindow) -> bool {
    #[cfg(target_os = "linux")]
    {
        return on_main(c, |_| {
            use gtk::gdk::prelude::*;
            let display = gtk::gdk::Display::default()?;
            let pointer = display.default_seat()?.pointer()?;
            let root = display.default_screen().root_window()?;
            let (_, _, _, mask) = root.device_position(&pointer);
            Some(mask.contains(gtk::gdk::ModifierType::BUTTON1_MASK))
        })
        .flatten()
        .unwrap_or(false);
    }
    #[allow(unreachable_code)]
    false
}

/// Runs `f` on the GUI thread and waits for its answer. Not to be called from the GUI thread.
fn on_main<T: Send + 'static>(c: &WebviewWindow, f: impl FnOnce(&WebviewWindow) -> T + Send + 'static) -> Option<T> {
    let (tx, rx) = std::sync::mpsc::channel();
    let w = c.clone();
    c.run_on_main_thread(move || {
        let _ = tx.send(f(&w));
    })
    .ok()?;
    rx.recv_timeout(Duration::from_secs(2)).ok()
}

pub fn create(app: &AppHandle) -> tauri::Result<()> {
    let companion = WebviewWindowBuilder::new(app, COMPANION, WebviewUrl::App("index.html?view=companion".into()))
        .title("Fanta")
        .inner_size(COMPANION_SIZE.0, COMPANION_SIZE.1)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        // GTK doesn't resize the web content of a non-resizable window when we
        // grow it for a speech bubble; it's frameless, so users can't resize it anyway.
        .resizable(true)
        .visible_on_all_workspaces(true)
        .visible(false)
        .build()?;
    place_companion(app, &companion);
    STEALTH.store(
        db::get_setting(&app.state::<AppState>().db.lock().unwrap(), STEALTH_KEY).ok().flatten().as_deref() == Some("1"),
        Ordering::Relaxed,
    );
    companion.show()?;
    if stealth() {
        // A move asked for before the window is mapped can be lost, so place the
        // corner icon once it's on screen (and again once the WM has settled it).
        let app2 = app.clone();
        tauri::async_runtime::spawn(async move {
            for ms in [50, 300] {
                tokio::time::sleep(Duration::from_millis(ms)).await;
                GEOMETRY.lock().unwrap().rect = None;
                let _ = apply_layout(&app2);
            }
        });
    }

    let panel = WebviewWindowBuilder::new(app, PANEL, WebviewUrl::App("index.html?view=panel".into()))
        .title("Fanta")
        .inner_size(PANEL_SIZE.0, PANEL_SIZE.1)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        // Needed for GTK to resize the web content when the panel is enlarged.
        .resizable(true)
        .visible(false)
        .build()?;

    let app2 = app.clone();
    companion.on_window_event(move |e| match e {
        WindowEvent::Moved(_) => {
            if panel_visible(&app2) {
                let _ = position_panel(&app2);
            }
        }
        WindowEvent::CloseRequested { api, .. } => api.prevent_close(),
        _ => {}
    });
    let app3 = app.clone();
    panel.on_window_event(move |e| match e {
        WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            let _ = hide_panel(&app3);
        }
        // A window-manager maximize (Super+Up, a title-bar double-click) would leave the
        // panel detached from Fanta and restore it to wherever the WM likes; turn it
        // into our own enlarge, which we can always undo back beside her.
        WindowEvent::Resized(_) => {
            if let Some(p) = app3.get_webview_window(PANEL) {
                if p.is_maximized().unwrap_or(false) {
                    let _ = p.unmaximize();
                    if !panel_expanded() && panel_visible(&app3) {
                        let _ = expand_panel(&app3, true);
                    }
                }
            }
        }
        _ => {}
    });
    Ok(())
}

/// Restores the saved spot, or defaults to the bottom-right of the screen.
fn place_companion(app: &AppHandle, w: &WebviewWindow) {
    let (saved, saved_size) = {
        let state = app.state::<AppState>();
        let conn = state.db.lock().unwrap();
        (db::get_setting(&conn, POS_KEY).ok().flatten(), db::get_setting(&conn, POS_SIZE_KEY).ok().flatten())
    };
    let scale = w.scale_factor().unwrap_or(1.0);
    let pos = saved.and_then(|s| {
        let (x, y) = s.split_once(',')?;
        Some(PhysicalPosition::new(x.parse::<i32>().ok()?, y.parse::<i32>().ok()?))
    });
    // The spot is the compact window's corner; if she was saved at another size,
    // keep her feet where they were rather than the corner.
    let was = saved_size
        .and_then(|s| {
            let (w, h) = s.split_once(',')?;
            Some((w.parse::<f64>().ok()?, h.parse::<f64>().ok()?))
        })
        .unwrap_or(OLD_COMPANION_SIZE);
    let pos = pos.map(|p| {
        PhysicalPosition::new(
            p.x + ((was.0 - COMPANION_SIZE.0) / 2.0 * scale).round() as i32,
            p.y + ((was.1 - COMPANION_SIZE.1) * scale).round() as i32,
        )
    });
    let monitor = w.primary_monitor().ok().flatten();
    let pos = match (pos, &monitor) {
        // Ignore a saved spot that's now off-screen (e.g. a monitor was unplugged).
        (Some(p), _)
            if w.available_monitors().unwrap_or_default().iter().any(|m| {
                let (mp, ms) = (m.position(), m.size());
                p.x >= mp.x && p.y >= mp.y && p.x < mp.x + ms.width as i32 - 40 && p.y < mp.y + ms.height as i32 - 40
            }) =>
        {
            p
        }
        (_, Some(m)) => {
            let scale = m.scale_factor();
            let (mp, ms) = (m.position(), m.size());
            PhysicalPosition::new(
                mp.x + ms.width as i32 - (COMPANION_SIZE.0 * scale) as i32 - MARGIN,
                mp.y + ms.height as i32 - (COMPANION_SIZE.1 * scale) as i32 - MARGIN * 3,
            )
        }
        _ => PhysicalPosition::new(100, 100),
    };
    let _ = w.set_position(pos);
    save_pos(app, pos.x, pos.y);
    let (cw, ch) = ((COMPANION_SIZE.0 * scale) as i32, (COMPANION_SIZE.1 * scale) as i32);
    let mut g = GEOMETRY.lock().unwrap();
    g.anchor = Some((pos.x + cw / 2, pos.y + ch));
    g.rect = Some((pos.x, pos.y, cw, ch));
    g.feet = (cw / 2, ch);
}

/// Saves where the compact window goes, with the size it's for.
fn save_pos(app: &AppHandle, x: i32, y: i32) {
    let state = app.state::<AppState>();
    let conn = state.db.lock().unwrap();
    let _ = db::set_setting(&conn, POS_KEY, &format!("{x},{y}"));
    let _ = db::set_setting(&conn, POS_SIZE_KEY, &format!("{},{}", COMPANION_SIZE.0, COMPANION_SIZE.1));
}

/// On screen: shown and not minimized.
fn panel_visible(app: &AppHandle) -> bool {
    app.get_webview_window(PANEL)
        .map(|p| p.is_visible().unwrap_or(false) && !p.is_minimized().unwrap_or(false))
        .unwrap_or(false)
}

/// Puts the panel beside the companion, on whichever side has room; or, when
/// enlarged, over the whole usable area of Fanta's screen.
fn position_panel(app: &AppHandle) -> tauri::Result<()> {
    layout_panel(app, EXPANDED.load(Ordering::Relaxed))
}

fn layout_panel(app: &AppHandle, expanded: bool) -> tauri::Result<()> {
    let (Some(c), Some(p)) = (app.get_webview_window(COMPANION), app.get_webview_window(PANEL)) else {
        return Ok(());
    };
    if expanded {
        let Some(m) = c.current_monitor()?.or(c.primary_monitor()?) else { return Ok(()) };
        let area = m.work_area();
        p.set_size(area.size)?;
        return p.set_position(area.position);
    }
    if p.is_maximized()? {
        p.unmaximize()?;
    }
    let scale = p.scale_factor()?;
    if stealth() {
        let (w, h) = ((STEALTH_PANEL_SIZE.0 * scale) as i32, (STEALTH_PANEL_SIZE.1 * scale) as i32);
        let Some((ix, iy, iw, ih)) = stealth_icon_rect(&c)? else { return Ok(()) };
        let size = PhysicalSize::new(w as u32, h as u32);
        if !p.is_visible()? || p.outer_size()? != size {
            p.set_size(size)?;
        }
        // Right edges line up and it hangs just under the icon, like a dropdown.
        return p.set_position(PhysicalPosition::new(ix + iw - w, iy + ih + (STEALTH_GAP as f64 * scale) as i32));
    }
    let compact = PhysicalSize::new((PANEL_SIZE.0 * scale) as u32, (PANEL_SIZE.1 * scale) as u32);
    // The cached size goes stale while the window is hidden, so always resize then.
    if !p.is_visible()? || p.outer_size()? != compact {
        p.set_size(compact)?;
    }
    let cpos = c.outer_position()?;
    let csize = c.outer_size()?;
    let psize = compact;
    let Some(m) = c.current_monitor()?.or(c.primary_monitor()?) else { return Ok(()) };
    let (mp, ms) = (m.position(), m.size());
    let (left, right) = (mp.x, mp.x + ms.width as i32);
    let (top, bottom) = (mp.y, mp.y + ms.height as i32);

    let room_left = cpos.x - left;
    let x = if room_left >= psize.width as i32 {
        cpos.x - psize.width as i32 + 10
    } else {
        cpos.x + csize.width as i32 - 10
    };
    // Bottom edges line up, so the panel looks like it grows out of Fanta.
    let y = cpos.y + csize.height as i32 - psize.height as i32;
    let x = x.clamp(left, (right - psize.width as i32).max(left));
    let y = y.clamp(top, (bottom - psize.height as i32).max(top));
    p.set_position(PhysicalPosition::new(x, y))
}

pub fn show_panel(app: &AppHandle) -> tauri::Result<()> {
    let Some(p) = app.get_webview_window(PANEL) else { return Ok(()) };
    if let Some(c) = app.get_webview_window(COMPANION) {
        c.show()?;
    }
    // The window manager may have minimized it (a keyboard shortcut).
    p.unminimize()?;
    // Always map it at its compact size beside Fanta. Mapped at screen size, the
    // window manager auto-maximizes it and later restores it to a spot of its own
    // choosing, away from her; the enlarged layout is applied once it's on screen.
    layout_panel(app, false)?;
    p.show()?;
    if panel_expanded() {
        position_panel(app)?;
    }
    p.set_focus()?;
    settle(app);
    let _ = app.emit("panel://visible", true);
    Ok(())
}

/// The window manager places a newly mapped window, and finishes an unmaximize,
/// after our requests; re-apply the layout once it's done so the panel stays put.
fn settle(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        for ms in [60, 200] {
            tokio::time::sleep(Duration::from_millis(ms)).await;
            if panel_visible(&app) {
                let _ = position_panel(&app);
            }
        }
    });
}

/// Enlarges the panel to fill the screen, or puts it back beside Fanta.
pub fn expand_panel(app: &AppHandle, expanded: bool) -> tauri::Result<()> {
    EXPANDED.store(expanded, Ordering::Relaxed);
    position_panel(app)?;
    settle(app);
    let _ = app.emit("panel://expanded", expanded);
    Ok(())
}

pub fn panel_expanded() -> bool {
    EXPANDED.load(Ordering::Relaxed)
}

/// Tucks the panel back into Fanta: back to its normal size beside her, and
/// hidden until she's clicked. A real minimize would leave it as a separate
/// window in the taskbar, detached from her.
pub fn minimize_panel(app: &AppHandle) -> tauri::Result<()> {
    if EXPANDED.swap(false, Ordering::Relaxed) {
        let _ = app.emit("panel://expanded", false);
    }
    hide_panel(app)
}

/// Hides the panel. It's shrunk back beside Fanta first, while still on screen,
/// so it's never hidden (and later re-shown) at screen size; whether it was
/// enlarged is remembered and restored when it's next shown.
pub fn hide_panel(app: &AppHandle) -> tauri::Result<()> {
    if let Some(p) = app.get_webview_window(PANEL) {
        if p.is_maximized()? {
            p.unmaximize()?;
        }
        if p.is_visible()? {
            layout_panel(app, false)?;
        }
        p.hide()?;
    }
    let _ = app.emit("panel://visible", false);
    Ok(())
}

/// Moves Fanta, and the panel with her, by the pointer: the panel's header is a
/// handle for the pair, so the panel can't be dragged away on its own.
pub fn drag_companion(app: &AppHandle) -> tauri::Result<()> {
    if panel_expanded() {
        return Ok(());
    }
    begin_drag(app)
}

/// Starts a window-manager drag of Fanta. Her new spot is taken from where the
/// window ends up once the button is released; until then her window keeps its
/// size, and any bubble opened or closed meanwhile is applied afterwards.
pub fn begin_drag(app: &AppHandle) -> tauri::Result<()> {
    // The stealth icon stays in its corner.
    if stealth() {
        return Ok(());
    }
    let Some(c) = app.get_webview_window(COMPANION) else { return Ok(()) };
    {
        let mut g = GEOMETRY.lock().unwrap();
        if g.dragging {
            return Ok(());
        }
        g.dragging = true;
    }
    if let Err(e) = c.start_dragging() {
        GEOMETRY.lock().unwrap().dragging = false;
        return Err(e);
    }
    let app = app.clone();
    std::thread::spawn(move || {
        let started = Instant::now();
        // The window manager takes the pointer for the drag; poll the button instead of waiting for events.
        while started.elapsed() < Duration::from_secs(120) {
            std::thread::sleep(Duration::from_millis(40));
            if !button_held(&c) {
                break;
            }
        }
        // Let the last move land.
        std::thread::sleep(Duration::from_millis(150));
        let live = live_rect(&c);
        let scale = c.scale_factor().unwrap_or(1.0);
        {
            let mut g = GEOMETRY.lock().unwrap();
            g.dragging = false;
            if let Some((x, y, w, h)) = live {
                // The window kept its size during the drag, so her feet are where they were inside it.
                g.anchor = Some((x + g.feet.0, y + g.feet.1));
                g.rect = Some((x, y, w, h));
                let (ax, ay) = (x + g.feet.0, y + g.feet.1);
                let (cw, ch) = ((COMPANION_SIZE.0 * scale) as i32, (COMPANION_SIZE.1 * scale) as i32);
                // Saved as where the compact window goes, so a bubble doesn't shift her on restart.
                save_pos(&app, ax - cw / 2, ay - ch);
            }
        }
        // Re-fit the window around her new spot (and apply a bubble that came or went mid-drag).
        let _ = apply_layout(&app);
        if panel_visible(&app) {
            let _ = position_panel(&app);
        }
    });
    Ok(())
}

pub fn toggle_panel(app: &AppHandle) -> tauri::Result<()> {
    if panel_visible(app) {
        hide_panel(app)
    } else {
        show_panel(app)
    }
}

pub fn toggle_companion(app: &AppHandle) -> tauri::Result<()> {
    let Some(c) = app.get_webview_window(COMPANION) else { return Ok(()) };
    if c.is_visible()? {
        hide_panel(app)?;
        c.hide()
    } else {
        c.show()
    }
}

/// Grows the companion window to fit a speech bubble, keeping Fanta's feet where
/// they are, and shrinks it back so it doesn't block clicks when idle. Returns
/// where she stands inside the window, for the companion view to draw her there.
pub fn set_companion_bubble(app: &AppHandle, bubble: bool) -> tauri::Result<CompanionLayout> {
    GEOMETRY.lock().unwrap().bubble = bubble;
    apply_layout(app)
}

/// Fits the window around Fanta's spot for the wanted bubble state, and tells the
/// companion view where she stands in it.
fn apply_layout(app: &AppHandle) -> tauri::Result<CompanionLayout> {
    let Some(c) = app.get_webview_window(COMPANION) else {
        return Ok(CompanionLayout { x: COMPANION_SIZE.0 / 2.0, y: COMPANION_SIZE.1, dx: 0.0, below: false, stealth: stealth() });
    };
    let scale = c.scale_factor()?;
    if stealth() {
        return apply_stealth_layout(app, &c, scale);
    }
    let mut g = GEOMETRY.lock().unwrap();
    if g.dragging {
        // Applied when the drag ends.
        return Ok(layout_of(&g, scale));
    }
    let anchor = match g.anchor {
        Some(a) => a,
        None => {
            let p = c.outer_position()?;
            let s = c.outer_size()?;
            (p.x + s.width as i32 / 2, p.y + s.height as i32)
        }
    };
    g.anchor = Some(anchor);
    let (cw, ch) = ((COMPANION_SIZE.0 * scale) as i32, (COMPANION_SIZE.1 * scale) as i32);
    let (rect, below) = if g.bubble {
        let (w, h) = ((COMPANION_BUBBLE_SIZE.0 * scale) as i32, (COMPANION_BUBBLE_SIZE.1 * scale) as i32);
        let area = work_area_at(&c, anchor)?;
        bubble_rect(anchor, (w, h), ch, area)
    } else {
        // The compact window goes exactly where the user left her.
        ((anchor.0 - cw / 2, anchor.1 - ch, cw, ch), false)
    };
    g.feet = (anchor.0 - rect.0, anchor.1 - rect.1);
    g.below = below;
    let changed = g.rect != Some(rect);
    g.rect = Some(rect);
    let layout = layout_of(&g, scale);
    drop(g);
    if changed {
        move_resize(&c, rect.0, rect.1, rect.2, rect.3)?;
    }
    let _ = app.emit_to(COMPANION, "companion://layout", layout);
    Ok(layout)
}

/// The corner icon's rect (physical): at the right edge of the primary monitor's
/// usable area, below a maximized browser's toolbars (`STEALTH_TOP`).
fn stealth_icon_rect(c: &WebviewWindow) -> tauri::Result<Option<(i32, i32, i32, i32)>> {
    let Some(m) = c.primary_monitor()?.or(c.current_monitor()?) else { return Ok(None) };
    let scale = m.scale_factor();
    let a = m.work_area();
    let size = (STEALTH_ICON * scale) as i32;
    let inset = (STEALTH_INSET as f64 * scale) as i32;
    let right = a.position.x + a.size.width as i32 - inset;
    Ok(Some((right - size, a.position.y + (STEALTH_TOP * scale) as i32, size, size)))
}

/// Stealth: the window is the icon, or (with a bubble) a taller window whose
/// top-right corner is the icon, so the icon never moves while the peek opens.
fn apply_stealth_layout(app: &AppHandle, c: &WebviewWindow, scale: f64) -> tauri::Result<CompanionLayout> {
    let Some((ix, iy, iw, ih)) = stealth_icon_rect(c)? else {
        return Ok(CompanionLayout { x: 0.0, y: 0.0, dx: 0.0, below: true, stealth: true });
    };
    let mut g = GEOMETRY.lock().unwrap();
    let rect = if g.bubble {
        let (w, h) = ((STEALTH_PEEK_SIZE.0 * scale) as i32, (STEALTH_PEEK_SIZE.1 * scale) as i32);
        (ix + iw - w, iy, w, h)
    } else {
        (ix, iy, iw, ih)
    };
    let changed = g.rect != Some(rect);
    g.rect = Some(rect);
    let layout = CompanionLayout { x: rect.2 as f64 / scale, y: 0.0, dx: 0.0, below: true, stealth: true };
    drop(g);
    if changed {
        move_resize(c, rect.0, rect.1, rect.2, rect.3)?;
    }
    let _ = app.emit_to(COMPANION, "companion://layout", layout);
    Ok(layout)
}

/// Turns stealth mode on or off (remembered), and moves Fanta and the panel to match.
pub fn set_stealth(app: &AppHandle, on: bool) -> tauri::Result<()> {
    STEALTH.store(on, Ordering::Relaxed);
    let _ = db::set_setting(&app.state::<AppState>().db.lock().unwrap(), STEALTH_KEY, if on { "1" } else { "0" });
    {
        // Back from stealth: the normal window goes back around her saved spot.
        let mut g = GEOMETRY.lock().unwrap();
        g.rect = None;
    }
    if let Some(c) = app.get_webview_window(COMPANION) {
        c.show()?;
    }
    apply_layout(app)?;
    if panel_visible(app) && !panel_expanded() {
        position_panel(app)?;
        settle(app);
    }
    let _ = app.emit("companion://mode", on);
    let _ = app.emit("prefs://changed", ());
    Ok(())
}

/// The bubble-sized window around Fanta's feet at `anchor`: above her when there's
/// room, else below her, and pulled inside the work area (the window manager would
/// otherwise shove it there itself). Returns the rect and whether the bubble is below.
fn bubble_rect(
    anchor: (i32, i32),
    (w, h): (i32, i32),
    her_height: i32,
    area: Option<(i32, i32, i32, i32)>,
) -> ((i32, i32, i32, i32), bool) {
    let (ax, ay) = anchor;
    let mut x = ax - w / 2;
    let mut y = ay - h;
    let mut below = false;
    if let Some((left, top, aw, ah)) = area {
        let (right, bottom) = (left + aw, top + ah);
        if y < top {
            // No room for the bubble above her: the window starts at her head instead.
            below = true;
            y = ay - her_height;
        }
        x = x.min(right - w).max(left);
        y = y.min(bottom - h).max(top);
        // Never so far that she'd fall out of the window.
        y = y.max(ay - h).min(ay - her_height.min(h));
    }
    ((x, y, w, h), below)
}

/// The usable area (minus panels/docks) of the monitor Fanta stands on, as x, y, w, h.
fn work_area_at(c: &WebviewWindow, (x, y): (i32, i32)) -> tauri::Result<Option<(i32, i32, i32, i32)>> {
    let monitors = c.available_monitors()?;
    let on = monitors.iter().find(|m| {
        let (p, s) = (m.position(), m.size());
        x >= p.x && x < p.x + s.width as i32 && y > p.y && y <= p.y + s.height as i32
    });
    let m = match on {
        Some(m) => Some(m.clone()),
        None => c.current_monitor()?.or(c.primary_monitor()?),
    };
    Ok(m.map(|m| {
        let a = m.work_area();
        (a.position.x, a.position.y, a.size.width as i32, a.size.height as i32)
    }))
}

/// Moves and resizes the window in one request. Done as two (which is all tao
/// offers, and GTK sends the move first), the window manager sees the old size
/// at the new spot: shrinking near the bottom of the screen, that hangs off the
/// edge, so it pushes the window up, and once shrunk Fanta was left floating
/// higher than before, every time a bubble closed.
fn move_resize(c: &WebviewWindow, x: i32, y: i32, w: i32, h: i32) -> tauri::Result<()> {
    #[cfg(target_os = "linux")]
    {
        use gtk::prelude::*;
        let scale = c.scale_factor()?;
        let to_logical = |v: i32| (v as f64 / scale).round() as i32;
        let win = c.clone();
        let (lx, ly, lw, lh) = (to_logical(x), to_logical(y), to_logical(w), to_logical(h));
        return c.run_on_main_thread(move || {
            let Ok(gw) = win.gtk_window() else { return };
            // Tell GTK the size it should keep, then apply both at once.
            gw.resize(lw, lh);
            match gw.window() {
                Some(gdk) => gdk.move_resize(lx, ly, lw, lh),
                None => gw.move_(lx, ly),
            }
        });
    }
    #[allow(unreachable_code)]
    {
        c.set_size(PhysicalSize::new(w as u32, h as u32))?;
        c.set_position(PhysicalPosition::new(x, y))
    }
}

#[cfg(test)]
mod tests {
    use super::bubble_rect;

    const AREA: Option<(i32, i32, i32, i32)> = Some((0, 32, 1920, 1168));

    #[test]
    fn bubble_goes_above_her_with_feet_kept() {
        let ((x, y, w, h), below) = bubble_rect((900, 800), (320, 410), 200, AREA);
        assert!(!below);
        assert_eq!((x + w / 2, y + h), (900, 800));
    }

    #[test]
    fn near_an_edge_the_window_is_pulled_in_but_her_feet_stay() {
        let ((x, y, w, h), below) = bubble_rect((1880, 1190), (320, 410), 200, AREA);
        assert!(!below);
        assert_eq!(x + w, 1920);
        assert!(y >= 32 && y + h >= 1190 && y <= 1190 - 200);
    }

    #[test]
    fn near_the_top_the_bubble_goes_below() {
        let ((_, y, _, h), below) = bubble_rect((900, 300), (320, 410), 200, AREA);
        assert!(below);
        assert_eq!(y, 100);
        assert!(y + h > 300);
    }
}
