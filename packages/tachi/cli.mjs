// Argument rules for bin/qa-init-tachi.mjs: pure, no keys, no network (tested in test/cli.test.mjs).

export const COMMANDS = Object.freeze({
  address: { role: 'agent', roles: ['agent', 'tester', 'developer'], sends: false },
  mint: { role: 'agent', roles: ['agent'], sends: true }, // only the token owner (the agent key) can mint
  fund: { role: 'developer', roles: ['developer', 'tester', 'agent'], sends: true },
  stake: { role: 'tester', roles: ['tester', 'developer', 'agent'], sends: true },
  refund: { role: 'developer', roles: ['developer', 'tester', 'agent'], sends: true },
});

export const USAGE = `qa-init-tachi: the Tachi rail's wallet steps (no browser wallet signs on Tachi). Keys: TACHI_MNEMONIC
(agent m/84'/1'/0'/0/0, tester /0/1, developer /0/3). Nothing is sent without --yes.

  address [--role agent|tester|developer]          EVM address, spendable sats, tUSDC and bond of a role
  mint --to <0x..> --usdc <n>                      agent only: mint test USDC to an address
  fund --usdc <n> --hours <n> [--role developer]   approve + createCampaign; prints the campaign id to register
  stake [--role tester]                            approve + stakeBond (0.50 tUSDC)
  refund --id <n> [--role developer]               refund what is left of an ended campaign

  node --env-file=.env packages/tachi/bin/qa-init-tachi.mjs <command> [options] [--yes]`;

const isEvm = (a) => typeof a === 'string' && /^0x[0-9a-fA-F]{40}$/.test(a);
const positive = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : null; };

/** argv (without node and the script) -> { cmd, role, yes, to?, usdc?, hours?, id? }; throws Error with a plain message. */
export function parseCli(argv) {
  const [cmd, ...rest] = argv;
  if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') return { cmd: 'help' };
  const spec = COMMANDS[cmd];
  if (!spec) throw new Error(`unknown command "${cmd}"`);
  const opts = { yes: false };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === '--yes') { opts.yes = true; continue; }
    if (!['--role', '--to', '--usdc', '--hours', '--id'].includes(a)) throw new Error(`unknown option "${a}"`);
    const v = rest[++i];
    if (v === undefined || v.startsWith('--')) throw new Error(`${a} needs a value`);
    opts[a.slice(2)] = v;
  }
  const role = opts.role ?? spec.role;
  if (!spec.roles.includes(role)) throw new Error(`${cmd} cannot be signed by --role ${role} (allowed: ${spec.roles.join(', ')})`);
  const out = { cmd, role, yes: opts.yes };
  if (cmd === 'mint') {
    if (!isEvm(opts.to)) throw new Error('mint needs --to <0x + 40 hex>');
    out.to = opts.to.toLowerCase();
  }
  if (cmd === 'mint' || cmd === 'fund') {
    out.usdc = positive(opts.usdc);
    if (out.usdc === null) throw new Error(`${cmd} needs --usdc <amount above 0>`);
  }
  if (cmd === 'fund') {
    out.hours = positive(opts.hours);
    if (out.hours === null) throw new Error('fund needs --hours <duration above 0>');
  }
  if (cmd === 'refund') {
    out.id = Number(opts.id);
    if (!Number.isInteger(out.id) || out.id <= 0) throw new Error('refund needs --id <campaign id, a whole number above 0>');
  }
  return out;
}

/** One line saying what a sending command will do. */
export function describe(c, signerEvm, dep) {
  const who = `${c.role} ${signerEvm}`;
  switch (c.cmd) {
    case 'mint': return `${who} mints ${c.usdc} tUSDC (token ${dep.token}) to ${c.to}`;
    case 'fund': return `${who} approves ${c.usdc} tUSDC to escrow ${dep.escrow}, then creates a campaign of ${c.usdc} tUSDC for ${c.hours} h`;
    case 'stake': return `${who} approves 0.5 tUSDC to escrow ${dep.escrow}, then stakes the tester bond`;
    case 'refund': return `${who} refunds campaign #${c.id} on escrow ${dep.escrow} (only after its end time, to its developer)`;
    default: return '';
  }
}
