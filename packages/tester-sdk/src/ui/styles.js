// Lives inside a shadow root: nothing here leaks into the host app and the host's CSS cannot reach in.
// Tokens follow the qa-init version 3 look (dark surface that sits on top of any page).
export const CSS = `
:host{all:initial}
*{box-sizing:border-box}
.root{--bg:#131316;--panel:#1A1A1F;--raise:#212127;--line:#2C2C34;--text:#EDEDF0;--mute:#A0A0AB;--dim:#8A8A96;--violet:#8B93F2;--ok:#74D39A;--no:#F08A8A;--wait:#E7C06B;
  font:400 15px/1.5 Geist,ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--text);-webkit-font-smoothing:antialiased;
  letter-spacing:normal;text-align:left;text-transform:none}
h2,p{margin:0}
h2{font-size:18px;font-weight:500;line-height:1.3}
p{font-size:14px;color:var(--mute)}
.mono{font-family:"Geist Mono",ui-monospace,SFMono-Regular,Menlo,monospace}
.hint{font-size:13px;color:var(--dim)}
.link{color:var(--violet);text-decoration:underline;text-underline-offset:2px}
.surf{background:var(--bg);color:var(--text);border:1px solid var(--line);border-radius:14px;padding:22px;display:flex;flex-direction:column;gap:14px;
  box-shadow:0 18px 40px rgba(0,0,0,.35);width:100%;max-width:360px;max-height:calc(100vh - 32px);overflow:auto}
label{display:flex;flex-direction:column;gap:6px;font-size:13px;color:var(--mute)}
input,textarea{font:inherit;font-size:14px;color:var(--text);background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:9px 11px;
  min-height:40px;width:100%;min-width:0;margin:0}
textarea{resize:vertical;min-height:64px}
input::placeholder,textarea::placeholder{color:var(--dim)}
.btn{font:inherit;font-weight:500;font-size:14px;padding:9px 14px;border-radius:8px;background:var(--violet);color:#111118;border:0;cursor:pointer;
  display:inline-flex;align-items:center;justify-content:center;min-height:40px;white-space:nowrap;text-decoration:none}
.btn.q{background:transparent;color:var(--text);border:1px solid var(--line)}
.btn[disabled]{opacity:.5;cursor:not-allowed}
input:focus-visible,textarea:focus-visible,.btn:focus-visible,.link:focus-visible{outline:2px solid var(--violet);outline-offset:2px}
.row{display:flex;gap:10px;flex-wrap:wrap}
.row .grow{flex:1}
.alert{font-size:13px;color:var(--no);background:#241A1C;border:1px solid #4A2C2E;border-radius:8px;padding:10px 12px}
.alert:empty{display:none}
.good{font-size:14px;color:var(--ok)}
.turn{border:1px solid var(--line);border-radius:8px;padding:10px;font-size:13px;color:var(--mute);min-height:65px;display:flex;flex-direction:column;gap:6px;justify-content:center}

/* /tester sign-in: covers whatever the app shows on that route */
.page{position:fixed;inset:0;background:rgba(15,15,18,.62);backdrop-filter:blur(3px);display:grid;place-items:center;padding:16px;overflow:auto}

/* floating pill */
.pill{position:fixed;left:50%;bottom:max(16px,env(safe-area-inset-bottom));transform:translateX(-50%);background:var(--bg);color:var(--text);
  border:1px solid var(--line);border-radius:999px;padding:6px 6px 6px 16px;display:flex;align-items:center;gap:10px;font-size:13px;
  box-shadow:0 10px 28px rgba(0,0,0,.35);max-width:calc(100vw - 16px)}
.pill .btn{border-radius:999px;min-height:36px;font-size:13px;padding:7px 13px}
.pill .state{display:inline-flex;gap:8px;align-items:center;white-space:nowrap}
.pill .dot{width:8px;height:8px;border-radius:50%;background:var(--no);flex:none}
.pill .time{color:var(--mute)}
.pill .msg{white-space:normal;max-width:340px}
@media (max-width:420px){.pill{padding-left:12px;gap:6px}.pill .btn{padding:7px 10px}}
@media (prefers-reduced-motion:no-preference){.pill .dot.live{animation:qa-pulse 1.6s ease-in-out infinite}}
@keyframes qa-pulse{50%{opacity:.35}}

/* report dialog */
.scrim{position:fixed;inset:0;background:rgba(15,15,18,.55);display:grid;place-items:center;padding:16px;overflow:auto}
`;
