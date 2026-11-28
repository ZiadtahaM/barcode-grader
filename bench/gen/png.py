"""A PNG writer whose bytes depend on nothing but the pixels.

zlib, Apple's zlib and zlib-ng compress the same data to different bytes, and which of them a Python
or a Pillow wheel uses depends on the platform (Pillow's Linux wheel uses the system's). So the
corpus is not compressed by any of them. Every row is filtered with PNG's "Up" filter (a row equal to
the one above becomes zeros, which is most rows of a barcode) and the result is written as one
deflate block: literals, runs coded as matches one pixel back, and a Huffman code built from their
counts with every tie broken by symbol number. Integer arithmetic only; any PNG reader decodes it."""
import heapq, struct, zlib  # zlib: only its crc32 and adler32 checksums, which are the same everywhere
import numpy as np

# match length 3..258 -> length symbol 257.., number of extra bits, their value
_LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258]
_LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0]
_LEN_SYM = np.zeros(259, dtype=np.int32)
_LEN_XN = np.zeros(259, dtype=np.uint8)
_LEN_XV = np.zeros(259, dtype=np.uint32)
for _l in range(3, 259):
    _i = 28 if _l == 258 else max(k for k in range(28) if _LEN_BASE[k] <= _l)
    _LEN_SYM[_l], _LEN_XN[_l], _LEN_XV[_l] = 257 + _i, _LEN_EXTRA[_i], _l - _LEN_BASE[_i]
# the code-length alphabet's order in the block header (RFC 1951, 3.2.7)
_CL_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15]


def _rev(v, n):
    r = 0
    for _ in range(n):
        r = (r << 1) | (v & 1)
        v >>= 1
    return r


def _code_lengths(freq, limit=15):
    """Huffman code lengths for the symbols with a count; ties go to the lower symbol, then to the
    older node. If the tree comes out deeper than deflate allows, the counts are halved and it is
    built again."""
    freq = [int(f) for f in freq]
    while True:
        heap = [(f, s, None, None) for s, f in enumerate(freq) if f > 0]
        heapq.heapify(heap)
        order = len(freq)
        while len(heap) > 1:
            a, b = heapq.heappop(heap), heapq.heappop(heap)
            heapq.heappush(heap, (a[0] + b[0], order, a, b))
            order += 1
        lengths = [0] * len(freq)
        stack = [(heap[0], 0)]
        while stack:
            (_, s, a, b), depth = stack.pop()
            if a is None:
                lengths[s] = max(1, depth)
            else:
                stack += [(a, depth + 1), (b, depth + 1)]
        if max(lengths) <= limit:
            return lengths
        freq = [(f + 1) // 2 if f > 0 else 0 for f in freq]


def _canonical(lengths):
    """the codes of a canonical Huffman code, each already reversed for deflate's low-bit-first stream"""
    codes, code = [0] * len(lengths), 0
    for n in range(1, max(lengths) + 1):
        for s, l in enumerate(lengths):
            if l == n:
                codes[s] = _rev(code, n)
                code += 1
        code <<= 1
    return codes


def deflate(data, dist):
    """zlib stream of the bytes `data` (a uint8 array): literals, and runs that repeat the bytes `dist` back."""
    N = len(data)
    same = np.zeros(N, dtype=bool)
    same[dist:] = data[dist:] == data[:-dist]
    start = same & ~np.concatenate(([False], same[:-1]))
    end = same & ~np.concatenate((same[1:], [False]))
    starts, ends = np.flatnonzero(start).astype(np.int32), np.flatnonzero(end).astype(np.int32)
    run_len = ends - starts + 1  # per run
    at_same = np.flatnonzero(same).astype(np.int32)  # the bytes inside runs
    run_of = np.cumsum(start, dtype=np.int32)[at_same] - 1
    pos = at_same - starts[run_of]  # how far into its run each of them is
    L = run_len[run_of]
    del run_of
    chunk = np.minimum(258, L - pos)  # a run is cut into matches of 258
    head = (pos % 258 == 0) & (chunk >= 3)
    # the last 1 or 2 bytes of a run that the 258s leave over stay literals
    tail = (L % 258 < 3) & (pos >= L - L % 258)
    sym = data.astype(np.int32)  # one token per byte: its literal ...
    xn = np.zeros(N, dtype=np.uint8)
    xv = np.zeros(N, dtype=np.uint32)
    sym[at_same[~tail & ~head]] = -1  # ... nothing for a byte inside a match ...
    h = at_same[head]
    sym[h], xn[h], xv[h] = _LEN_SYM[chunk[head]], _LEN_XN[chunk[head]], _LEN_XV[chunk[head]]  # ... the match at its first byte
    del same, start, end, at_same, pos, L, chunk, head, tail, h
    keep = sym >= 0
    sym, xn, xv = sym[keep], xn[keep], xv[keep]
    is_match = sym > 256

    freq = np.bincount(sym, minlength=286)
    freq[256] = 1  # end of block
    ll_len = _code_lengths(freq)
    ll_code = _canonical(ll_len)
    # two distance codes of one bit each (a complete code): distance 1, and distance 2 or `dist`
    d_sym = {1: 0, 2: 1, 3: 2, 4: 3}[dist]
    d_len = [0] * 30
    d_len[0] = d_len[d_sym if d_sym else 1] = 1
    d_code = _canonical(d_len)[d_sym]

    # block header: last block, dynamic Huffman; every code length written as itself in 4 bits
    head_bits = [(1, 1), (2, 2), (286 - 257, 5), (30 - 1, 5), (19 - 4, 4)]
    head_bits += [(4 if s < 16 else 0, 3) for s in _CL_ORDER]
    head_bits += [(_rev(l, 4), 4) for l in ll_len + d_len]
    hv = np.array([v for v, _ in head_bits], dtype=np.uint32)
    hn = np.array([n for _, n in head_bits], dtype=np.uint8)

    code = np.array(ll_code, dtype=np.uint32)[sym]
    n = np.array(ll_len, dtype=np.uint8)[sym]
    bits = code | (xv << n)
    n = n + xn
    bits[is_match] |= np.uint32(d_code) << n[is_match]
    n[is_match] += 1
    bits = np.concatenate((hv, bits, np.array([ll_code[256]], dtype=np.uint32)))
    n = np.concatenate((hn, n, np.array([ll_len[256]], dtype=np.uint8)))
    at = np.cumsum(n, dtype=np.int64) - n
    total = int(at[-1]) + int(n[-1])
    out = np.zeros((total + 7) // 8 + 4, dtype=np.uint8)
    shifted = bits << (at & 7).astype(np.uint32)  # at most 15 + 5 + 1 + 7 bits
    byte = at >> 3
    for k in range(4):
        part = ((shifted >> np.uint32(8 * k)) & np.uint32(0xFF)).astype(np.uint8)
        nz = part != 0
        np.bitwise_or.at(out, byte[nz] + k, part[nz])
    body = out[: (total + 7) // 8].tobytes()
    return b"\x78\x01" + body + struct.pack(">I", zlib.adler32(data.tobytes()) & 0xFFFFFFFF)


def png_bytes(a, dpi=None):
    """a: uint8 array, (h, w) grey or (h, w, 3) RGB. dpi: written as a pHYs chunk when given."""
    a = np.ascontiguousarray(a, dtype=np.uint8)
    h, w = a.shape[:2]
    comps = 1 if a.ndim == 2 else a.shape[2]
    if comps not in (1, 3):
        raise ValueError("grey or RGB only")
    rows = a.reshape(h, w * comps)
    raw = np.empty((h, w * comps + 1), dtype=np.uint8)
    raw[:, 0] = 2  # filter type Up
    raw[0, 1:] = rows[0]
    raw[1:, 1:] = rows[1:] - rows[:-1]  # modulo 256

    def chunk(kind, body):
        return struct.pack(">I", len(body)) + kind + body + struct.pack(">I", zlib.crc32(kind + body) & 0xFFFFFFFF)

    out = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 0 if comps == 1 else 2, 0, 0, 0))
    if dpi:
        ppm = int(dpi / 0.0254 + 0.5)
        out += chunk(b"pHYs", struct.pack(">IIB", ppm, ppm, 1))
    return out + chunk(b"IDAT", deflate(raw.reshape(-1), comps)) + chunk(b"IEND", b"")
