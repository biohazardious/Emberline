/** The first bytes of made-up programs, for tests. */

export function elfHeader(
  opts: { type?: number; machine?: number; entry?: number; segments?: number[]; wide?: boolean } = {},
): Buffer {
  const { type = 2, machine = 62, entry = 0x401000, segments = [1], wide = true } = opts;
  const h = Buffer.alloc(512);
  h.set([0x7f, 0x45, 0x4c, 0x46, wide ? 2 : 1, 1, 1, 0]);
  h.writeUInt16LE(type, 16);
  h.writeUInt16LE(machine, 18);
  const size = wide ? 56 : 32;
  const start = wide ? 64 : 52;
  if (wide) {
    h.writeBigUInt64LE(BigInt(entry), 24);
    h.writeBigUInt64LE(BigInt(start), 32);
  } else {
    h.writeUInt32LE(entry, 24);
    h.writeUInt32LE(start, 28);
  }
  h.writeUInt16LE(size, wide ? 54 : 42);
  h.writeUInt16LE(segments.length, wide ? 56 : 44);
  segments.forEach((segment, i) => h.writeUInt32LE(segment, start + i * size));
  return h;
}

export function peHeader(machine = 0x8664, characteristics = 0x22): Buffer {
  const h = Buffer.alloc(512);
  h.write('MZ', 0, 'latin1');
  h.writeUInt32LE(0x80, 0x3c);
  h.write('PE\0\0', 0x80, 'latin1');
  h.writeUInt16LE(machine, 0x84);
  h.writeUInt16LE(characteristics, 0x80 + 22);
  return h;
}

export function machoHeader(cpu = 0x0100000c, type = 2): Buffer {
  const h = Buffer.alloc(512);
  h.writeUInt32LE(0xfeedfacf, 0);
  h.writeUInt32LE(cpu, 4);
  h.writeUInt32LE(type, 12);
  return h;
}
