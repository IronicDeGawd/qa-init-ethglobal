// Lives inside a shadow root: nothing here leaks into the host app and the host's CSS cannot reach in.
// Tokens follow the qa-init light look (same palette, square geometry and mono labels as the web app). Panels carry a
// 1px near-black outline and a crisp offset shadow so they stand clear of any host page, light or dark.
// System font stacks only: the package never downloads fonts.
export const CSS = `
:host{all:initial}
*{box-sizing:border-box}
.root{--bg:#FFFFFF;--soft:#F6F7F9;--line:#E4E6EB;--edge:#8A8F9A;--ink:#0D0E12;--mute:#565B66;--faint:#8A8F9A;--blue:#2B45F5;--black:#0B0C10;
  --ok:#0B7A43;--no:#C02B2B;--wait:#9A5B00;
  --sans:Geist,ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;
  --mono:"Geist Mono",ui-monospace,SFMono-Regular,"SF Mono",Menlo,Consolas,"Liberation Mono",monospace;
  font:400 15px/1.5 var(--sans);color:var(--ink);-webkit-font-smoothing:antialiased;color-scheme:light;
  letter-spacing:normal;text-align:left;text-transform:none}
h2,p{margin:0}
h2{font-size:22px;font-weight:500;line-height:1.2;letter-spacing:-.015em;color:var(--ink)}
p{font-size:14px;line-height:1.55;color:var(--mute);text-wrap:pretty}
strong{font-weight:600;color:var(--ink)}
.mono{font-family:var(--mono)}
.hint{font-size:13px;line-height:1.5;color:var(--mute)}
.warn{color:var(--wait)}
.link{color:var(--blue);text-decoration:underline;text-underline-offset:3px}
.link:hover{text-decoration-thickness:2px}

/* panel: hairline-framed window with a mono index strip on top */
.surf{background:var(--bg);color:var(--ink);border:1px solid var(--black);border-radius:0;box-shadow:4px 4px 0 var(--black);
  display:flex;flex-direction:column;width:100%;max-width:404px;max-height:calc(100vh - 32px);max-height:calc(100dvh - 32px);overflow:auto}
.strip{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:10px 20px;border-bottom:1px solid var(--line);
  font:500 11px/1.4 var(--mono);letter-spacing:.12em;text-transform:uppercase;color:var(--mute);white-space:nowrap}
.strip b{font-weight:500;color:var(--blue)}
.strip .end{color:var(--ink)}
.body{display:flex;flex-direction:column;gap:16px;padding:22px 20px 20px}
.foot{display:flex;flex-direction:column;gap:6px;padding:14px 20px 16px;background:var(--soft);border-top:1px solid var(--line)}

label{display:flex;flex-direction:column;gap:7px;font:500 11px/1.4 var(--mono);letter-spacing:.12em;text-transform:uppercase;color:var(--mute)}
input,textarea{font:400 15px/1.4 var(--sans);letter-spacing:normal;text-transform:none;color:var(--ink);background:var(--bg);
  border:1px solid var(--edge);border-radius:0;padding:10px 12px;min-height:44px;width:100%;min-width:0;margin:0}
input.mono{font-family:var(--mono);font-size:14px}
textarea{resize:vertical;min-height:68px}
input::placeholder,textarea::placeholder{color:var(--faint)}
input:hover,textarea:hover{border-color:var(--mute)}
input:focus,textarea:focus{border-color:var(--black)}

/* buttons: black rectangle with a small square glyph (primary), underlined mono text (quiet) */
.btn{font:500 12px/1 var(--mono);letter-spacing:.12em;text-transform:uppercase;padding:0 18px;border-radius:0;background:var(--black);color:#FFFFFF;
  border:1px solid var(--black);cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:10px;min-height:44px;
  white-space:nowrap;text-decoration:none;margin:0}
.btn::before{content:"";width:6px;height:6px;background:currentColor;flex:none}
.btn:hover{background:var(--blue);border-color:var(--blue)}
.btn.q{background:transparent;color:var(--ink);border-color:transparent;padding:0 6px;text-decoration:underline;text-underline-offset:5px;
  text-decoration-thickness:1px}
.btn.q::before{display:none}
.btn.q:hover{color:var(--blue);background:transparent;border-color:transparent}
.btn[disabled]{opacity:.4;cursor:not-allowed}
.btn[disabled]:hover{background:var(--black);border-color:var(--black)}
.btn.q[disabled]:hover{background:transparent;color:var(--ink);border-color:transparent}
input:focus-visible,textarea:focus-visible,.btn:focus-visible,.link:focus-visible{outline:2px solid var(--blue);outline-offset:2px}
.row{display:flex;gap:12px;flex-wrap:wrap;align-items:center}
.row .grow{flex:1}

.alert{font-size:13px;line-height:1.5;color:var(--no);background:#FDF4F4;border:1px solid var(--no);border-left-width:3px;padding:10px 12px}
.alert:empty{display:none}
.good{display:flex;gap:10px;align-items:baseline;font-size:14px;color:var(--ok)}
.good::before{content:"";width:8px;height:8px;background:var(--ok);flex:none;transform:translateY(-1px)}
.note{display:flex;flex-direction:column;gap:4px;padding:12px 14px;background:var(--soft);border:1px solid var(--line)}
.turn{border:1px solid var(--line);background:var(--soft);padding:10px 12px;font-size:13px;color:var(--mute);min-height:67px;display:flex;
  flex-direction:column;gap:6px;justify-content:center}

/* /tester sign-in: covers whatever the app shows on that route with a dotted light ground */
.page{position:fixed;inset:0;background-color:var(--soft);
  background-image:radial-gradient(rgba(13,14,18,.16) 1px,transparent 1.2px);background-size:14px 14px;
  display:grid;place-items:center;padding:16px;overflow:auto}

/* floating pill */
.pill{position:fixed;left:50%;bottom:max(16px,env(safe-area-inset-bottom));transform:translateX(-50%);background:var(--bg);color:var(--ink);
  border:1px solid var(--black);border-radius:0;box-shadow:3px 3px 0 var(--black);padding:5px 5px 5px 14px;display:flex;align-items:center;gap:10px;
  font:400 13px/1.4 var(--sans);max-width:calc(100vw - 16px);width:max-content}
.pill .btn{min-height:34px;font-size:11px;padding:0 13px;gap:8px}
.pill .btn.q{padding:0 8px}
.pill .state{display:inline-flex;gap:9px;align-items:center;white-space:nowrap;font:500 11px/1 var(--mono);letter-spacing:.12em;text-transform:uppercase;color:var(--ink)}
.pill .dot{width:8px;height:8px;background:var(--no);flex:none}
.pill .time{font:500 12px/1 var(--mono);letter-spacing:.04em;font-variant-numeric:tabular-nums;color:var(--mute);padding-left:10px;margin-left:1px;border-left:1px solid var(--line);
  min-width:52px}
.pill .msg{white-space:normal;max-width:340px;display:flex;gap:10px;align-items:baseline}
.pill .msg::before{content:"";width:8px;height:8px;background:var(--mute);flex:none;transform:translateY(-1px)}
.pill .state.ask{text-transform:none;letter-spacing:normal;font:500 13px/1.3 var(--sans)}
@media (max-width:420px){
  .pill{padding-left:10px;gap:6px}
  .pill .state{gap:7px;letter-spacing:.06em}
  .pill .time{padding-left:7px;min-width:46px}
  .pill .btn{padding:0 10px;letter-spacing:.08em}
  .pill .btn.q{padding:0 6px}
  .body{padding:20px 16px 18px}.strip{padding:10px 16px}.foot{padding:12px 16px 14px}
}
@media (prefers-reduced-motion:no-preference){.pill .dot.live{animation:qa-blink 1.2s steps(1,end) infinite}}
@keyframes qa-blink{50%{opacity:0}}

/* report dialog */
.scrim{position:fixed;inset:0;background:rgba(11,12,16,.5);display:grid;place-items:center;padding:16px;overflow:auto}
.scrim .surf{max-width:432px}
@media (max-width:420px){.page,.scrim{padding:10px}.surf{max-height:calc(100vh - 20px);max-height:calc(100dvh - 20px)}}
`;
