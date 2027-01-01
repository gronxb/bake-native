# fixed.py <letters.rs>: the head, but between two flags only the count of the halves speaks, as in the parent.
import sys
p = sys.argv[1]; s = open(p, encoding='utf-8', newline='').read(); nl = '\r\n' if '\r\n' in s else '\n'
old = nl.join(['    if !letters_apart(prev, cur, between_flags) {', '        return false;', '    }', '']); assert s.count(old) == 1
open(p, 'w', encoding='utf-8', newline='').write(s.replace(old, old + nl.join(['    if ri(prev) && ri(cur) {', '        return true;', '    }', ''])))
