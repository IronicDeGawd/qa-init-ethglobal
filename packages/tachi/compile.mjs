// Compile a Solidity file with the repo's solc (0.8.39). Same settings as packages/hedera's compile, and
// evmVersion cancun is required on Tachi: solc 0.8.30+ defaults to Prague, which Tachi does not run yet.
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import solc from 'solc';

export const SOLC_SETTINGS = Object.freeze({ evmVersion: 'cancun', optimizer: { enabled: true, runs: 200 } });

export async function compile(file, contractName) {
  const content = await readFile(file, 'utf8');
  const out = JSON.parse(solc.compile(JSON.stringify({
    language: 'Solidity', sources: { [path.basename(file)]: { content } },
    settings: { ...SOLC_SETTINGS, outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object', 'evm.deployedBytecode.object', 'evm.deployedBytecode.immutableReferences'] } } },
  })));
  const errors = (out.errors || []).filter((e) => e.severity === 'error');
  if (errors.length) throw new Error(errors.map((e) => e.formattedMessage).join('\n'));
  const c = out.contracts[path.basename(file)][contractName];
  if (!c) throw new Error(`${contractName} not found in ${file}`);
  const immutableRanges = Object.values(c.evm.deployedBytecode.immutableReferences || {}).flat();
  return { abi: c.abi, bytecode: `0x${c.evm.bytecode.object}`, deployedBytecode: `0x${c.evm.deployedBytecode.object}`, immutableRanges, solcVersion: solc.version() };
}

/**
 * Runtime code with the immutable slots zeroed (ranges: solc's immutableReferences, { start, length } in bytes).
 * On-chain code carries the constructor's values there; masking both sides lets the rest be compared exactly.
 */
export function maskImmutables(code, ranges = []) {
  const hex = String(code).replace(/^0x/, '').toLowerCase().split('');
  for (const { start, length } of ranges) {
    if (2 * (start + length) > hex.length) throw new Error('immutable range is outside the code');
    hex.fill('0', 2 * start, 2 * (start + length));
  }
  return `0x${hex.join('')}`;
}

const SRC = new URL('../../contracts/src/', import.meta.url);
export const compileEscrow = () => compile(new URL('TachiCampaignEscrow.sol', SRC).pathname, 'TachiCampaignEscrow');
export const compileTestUsdc = () => compile(new URL('TestUSDC.sol', SRC).pathname, 'TestUSDC');
