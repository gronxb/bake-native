# More rules for ::before and ::after in the random pages, also hidden and empty ones.
import sys
p=sys.argv[1]; s=open(p).read(); a="    match rng.to(16) {"; assert s.count(a)==1
s=s.replace(a,'''    if rng.one(35) { return format!(".c{c}{}::{} {{ content: {}; {d} }} ", rng.of(&["", "", "", ":hover"]), rng.of(&["before", "after"]), rng.of(&["\\"*\\"", "\\"gen \\"", "\\" g\\"", "\\" - \\"", "\\"\\"", "none"])); }
'''+a)
open(p,'w').write(s)
