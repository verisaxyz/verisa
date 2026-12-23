import { keccak_256 } from '@noble/hashes/sha3';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils';
export const keccak256Text = (s) => '0x' + bytesToHex(keccak_256(utf8ToBytes(s)));
