# fnv.py <tree> <letters.rs>: the sum that the program of that tree must print in its BUILT line.
import sys
b = open(sys.argv[2], 'rb').read(); h = 0xcbf29ce484222325
for x in b: h = (h ^ x) * 0x100000001b3 & (1 << 64) - 1
print('SOURCE', sys.argv[1], len(b), 'bytes, fnv', '%016x' % h)
