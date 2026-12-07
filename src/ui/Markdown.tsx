import { memo, MouseEvent } from "react";
import ReactMarkdown, { Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { api } from "../api";
import { ExternalIcon } from "./Icons";

function label(href: string) {
  if (href.includes("teams.microsoft.com")) return "Join in Teams";
  try {
    return new URL(href).hostname.replace(/^www\./, "");
  } catch {
    return href;
  }
}

const components: Components = {
  // Links open in the browser, never inside the panel. A bare URL becomes a compact chip.
  a: ({ href = "", children }) => {
    const bare = typeof children === "string" && (children === href || children === href.replace(/^mailto:/, ""));
    const open = (e: MouseEvent) => {
      e.preventDefault();
      if (/^(https?:|mailto:)/.test(href)) api.openLink(href);
    };
    return bare ? (
      <a href={href} className="md-chip" onClick={open} title={href}>
        {label(href)}
        <ExternalIcon size={12} />
      </a>
    ) : (
      <a href={href} onClick={open} title={href}>
        {children}
      </a>
    );
  },
  table: ({ children }) => (
    <div className="md-table">
      <table>{children}</table>
    </div>
  ),
  img: ({ alt }) => <span className="muted">{alt ? `[${alt}]` : "[image]"}</span>,
};

/** Renders model output as GitHub-flavoured Markdown. Raw HTML is never rendered. */
function Markdown({ text, className = "" }: { text: string; className?: string }) {
  return (
    <div className={`md ${className}`}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components} skipHtml>
        {text}
      </ReactMarkdown>
    </div>
  );
}

export default memo(Markdown);
