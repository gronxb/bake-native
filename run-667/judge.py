# judge.py: the verdict of one part twice, by twice.py, before anybody sees a number. The same file in run-667/ and run-1137/.
import json, os, sys
sys.dont_write_bytecode = True; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))) # python3 -I leaves the script's own folder out
from twice import judged_twice
def judge(folder, part, pairs, judged):
    """(with all pairs, without the marked ones, the lines to print first, whether a pair is marked). Ends with exit 3 and without a number when the verdict does not hold."""
    line = open(f'{folder}/{part}-beside.txt', encoding='utf8').read().strip()
    try: marks = json.load(open(f'{folder}/{part}-marks.json', encoding='utf8'))
    except (FileNotFoundError, ValueError): sys.exit(f'{part}: nobody knows which pairs are marked. NO TABLE')
    if marks['looks'] != pairs: sys.exit(f'{part}: {marks["looks"]} looks for {pairs} pairs')
    found = judged_twice(marks, pairs, judged); marked = set(marks['pairs'])
    if 'closed' not in found: return found['all'], found['without'], f'{line}\n   {part}: {found["said"]}', bool(marked)
    try: audit = None if found['closed'].startswith('VOID') else open(f'{folder}/{part}-audit.txt', encoding='utf8').read().strip()
    except FileNotFoundError: audit = None
    if not audit: print(f'{line}\n{part}: {found["closed"]}\nNO TABLE: these lines go to the coordinator first'); sys.exit(3)
    return judged(lambda pair: True), judged(lambda pair: pair not in marked), f'{line}\n   {part}: {found["closed"]}\n   Audit: {audit}', True
