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
const COMPANION_SIZE: (f64, f64) = (170.0, 200.0);
const COMPANION_BUBBLE_SIZE: (f64, f64) = (320.0, 410.0);
const PANEL_SIZE: (f64, f64) = (420.0, 660.0);
const MARGIN: i32 = 24;
const POS_KEY: &str = "companion_pos";

/// Whether the panel fills the screen instead of sitting beside Fanta.
static EXPANDED: AtomicBool = AtomicBool::new(false);

/// Where Fanta stands, kept here rather than read back from the window manager:
/// a readback taken while a resize is still being applied pairs the new size with
/// the old position (or the other way round), and each bubble open/close then
/// nudged her a little further up the screen.
struct Geometry {
    /// Bottom-centre of the window (her feet), in physical pixels.
    anchor: Option<(i32, i32)>,
    /// The size we last gave the window.
    size: Option<(i32, i32)>,
    /// Moves before this instant come from our own resize, not from the user.
    ours_until: Option<Instant>,
}
static GEOMETRY: Mutex<Geometry> = Mutex::new(Geometry { anchor: None, size: None, ours_until: None });
/// How long the window manager may take to report the move from our own resize.
const SETTLE: Duration = Duration::from_millis(700);

fn read_anchor(c: &WebviewWindow) -> tauri::Result<(i32, i32)> {
    let (pos, size) = (c.outer_position()?, c.outer_size()?);
    Ok((pos.x + size.width as i32 / 2, pos.y + size.height as i32))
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
    companion.show()?;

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
        WindowEvent::Moved(pos) => {
            if let Some(c) = app2.get_webview_window(COMPANION) {
                let anchor = {
                    let mut g = GEOMETRY.lock().unwrap();
                    let ours = g.ours_until.is_some_and(|t| Instant::now() < t);
                    if !ours {
                        // The user dragged her (or the WM moved her): take the new spot.
                        let (w, h) = g.size.or_else(|| c.outer_size().ok().map(|s| (s.width as i32, s.height as i32))).unwrap_or_default();
                        g.anchor = Some((pos.x + w / 2, pos.y + h));
                    }
                    g.anchor
                };
                // Save where the compact window would be, so a bubble doesn't shift Fanta on restart.
                if let (Some((ax, ay)), Ok(scale)) = (anchor, c.scale_factor()) {
                    let (cw, ch) = ((COMPANION_SIZE.0 * scale) as i32, (COMPANION_SIZE.1 * scale) as i32);
                    let _ = db::set_setting(&app2.state::<AppState>().db.lock().unwrap(), POS_KEY, &format!("{},{}", ax - cw / 2, ay - ch));
                }
            }
            if panel_visible(&app2) {
                let _ = position_panel(&app2);
            }
        }
        WindowEvent::CloseRequested { api, .. } => api.prevent_close(),
        _ => {}
    });
    let app3 = app.clone();
    panel.on_window_event(move |e| {
        if let WindowEvent::CloseRequested { api, .. } = e {
            api.prevent_close();
            let _ = hide_panel(&app3);
        }
    });
    Ok(())
}

/// Restores the saved spot, or defaults to the bottom-right of the screen.
fn place_companion(app: &AppHandle, w: &WebviewWindow) {
    let saved = db::get_setting(&app.state::<AppState>().db.lock().unwrap(), POS_KEY).ok().flatten();
    let pos = saved.and_then(|s| {
        let (x, y) = s.split_once(',')?;
        Some(PhysicalPosition::new(x.parse::<i32>().ok()?, y.parse::<i32>().ok()?))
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
    let (Some(c), Some(p)) = (app.get_webview_window(COMPANION), app.get_webview_window(PANEL)) else {
        return Ok(());
    };
    if EXPANDED.load(Ordering::Relaxed) {
        let Some(m) = c.current_monitor()?.or(c.primary_monitor()?) else { return Ok(()) };
        let area = m.work_area();
        p.set_size(area.size)?;
        return p.set_position(area.position);
    }
    if p.is_maximized()? {
        p.unmaximize()?;
    }
    let scale = p.scale_factor()?;
    let compact = PhysicalSize::new((PANEL_SIZE.0 * scale) as u32, (PANEL_SIZE.1 * scale) as u32);
    if p.outer_size()? != compact {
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
    position_panel(app)?;
    p.show()?;
    p.set_focus()?;
    let _ = app.emit("panel://visible", true);
    Ok(())
}

/// Enlarges the panel to fill the screen, or puts it back beside Fanta.
pub fn expand_panel(app: &AppHandle, expanded: bool) -> tauri::Result<()> {
    EXPANDED.store(expanded, Ordering::Relaxed);
    position_panel(app)?;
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
    hide_panel(app)?;
    if EXPANDED.swap(false, Ordering::Relaxed) {
        position_panel(app)?;
        let _ = app.emit("panel://expanded", false);
    }
    Ok(())
}

pub fn hide_panel(app: &AppHandle) -> tauri::Result<()> {
    if let Some(p) = app.get_webview_window(PANEL) {
        p.hide()?;
    }
    let _ = app.emit("panel://visible", false);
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

/// Grows the companion window (upward, keeping Fanta's feet in place) to fit a
/// speech bubble, and shrinks it back so it doesn't block clicks when idle.
///
/// Returns how far (in logical pixels) Fanta sits right of the window's centre:
/// near a screen edge the bubble-sized window is pulled back on screen, and the
/// companion view shifts her by this much so she doesn't jump sideways.
pub fn set_companion_bubble(app: &AppHandle, bubble: bool) -> tauri::Result<f64> {
    let Some(c) = app.get_webview_window(COMPANION) else { return Ok(0.0) };
    let scale = c.scale_factor()?;
    let (w, h) = if bubble { COMPANION_BUBBLE_SIZE } else { COMPANION_SIZE };
    let (w, h) = ((w * scale) as i32, (h * scale) as i32);
    let mut g = GEOMETRY.lock().unwrap();
    let anchor = match g.anchor {
        Some(a) => a,
        None => read_anchor(&c)?,
    };
    g.anchor = Some(anchor);
    let (mut x, mut y) = (anchor.0 - w / 2, anchor.1 - h);
    // The compact window goes exactly where the user left her. The bigger one is
    // kept on screen by us: the window manager would otherwise shove it there
    // itself, and we'd lose track of where she really stands.
    if bubble {
        if let Some((ax, ay, aw, ah)) = work_area_at(&c, anchor)? {
            x = x.min(ax + aw - w).max(ax);
            y = y.min(ay + ah - h).max(ay);
        }
    }
    let offset = (anchor.0 - (x + w / 2)) as f64 / scale;
    let current = match g.size {
        Some(s) => s,
        None => c.outer_size().map(|s| (s.width as i32, s.height as i32))?,
    };
    let current_pos = c.outer_position()?;
    if current == (w, h) && (current_pos.x, current_pos.y) == (x, y) {
        g.size = Some(current);
        return Ok(offset);
    }
    g.size = Some((w, h));
    g.ours_until = Some(Instant::now() + SETTLE);
    drop(g);
    move_resize(&c, x, y, w, h)?;
    Ok(offset)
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
