"""Arknights v2.5.04+ 'LZ4AK' block decompressor.

UnityFS blocks are flagged as LZHAM (4) but contain a nibble-swapped LZ4 block.
Algorithm adapted from isHarryh/Ark-Unpacker (BSD-3-Clause) / MooncellWiki UnityPy.
"""
import lz4.block

ByteString = bytes | bytearray | memoryview


def _read_extra_length(data: ByteString, cur_pos: int, max_pos: int) -> tuple[int, int]:
    length = 0
    while cur_pos < max_pos:
        b = data[cur_pos]
        length += b
        cur_pos += 1
        if b != 0xFF:
            break
    return length, cur_pos


def decompress_lz4ak(compressed_data: ByteString, uncompressed_size: int) -> bytes:
    ip = 0
    op = 0
    buf = bytearray(compressed_data)
    compressed_size = len(compressed_data)

    while ip < compressed_size:
        literal_length = buf[ip] & 0xF
        match_length = (buf[ip] >> 4) & 0xF
        buf[ip] = (literal_length << 4) | match_length
        ip += 1

        if literal_length == 0xF:
            extra, ip = _read_extra_length(buf, ip, compressed_size)
            literal_length += extra
        ip += literal_length
        op += literal_length
        if op >= uncompressed_size:
            break

        offset = (buf[ip] << 8) | buf[ip + 1]
        buf[ip] = offset & 0xFF
        buf[ip + 1] = (offset >> 8) & 0xFF
        ip += 2
        if match_length == 0xF:
            extra, ip = _read_extra_length(buf, ip, compressed_size)
            match_length += extra
        match_length += 4
        op += match_length

    return lz4.block.decompress(bytes(buf), uncompressed_size)
