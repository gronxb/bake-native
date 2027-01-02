# mut.sh: each wrong change of my own must turn a test red. First all is green.
set -u; cd $W/new/native/rust; export CARGO_TARGET_DIR=$T/t CARGO_BUILD_BUILD_DIR=$T/t; C=crates/bake-core
t() { cargo test --locked -p bake-core --features url-ffi --no-fail-fast --lib --test text_words_of_another_display --test text_sent_once > "$L/$1.txt" 2>&1; echo "== $1: exit $?"; grep -E "^test .*FAILED|^error|^test result" "$L/$1.txt" | sort | uniq -c; [ $1 != green ] || grep -A12 "panicked" "$L/$1.txt" | cut -c1-500 | head -80; }
m() { n=$1; f=$2; cp $f $T/keep; python3 - "$f" "$3" "$4" <<'PY'
import sys
f,a,b=sys.argv[1:]; s=open(f).read(); assert s.count(a)==1,(a,s.count(a)); open(f,'w').write(s.replace(a,b))
PY
t $n; cp $T/keep $f; }
t green
m nowrap $C/src/doc.rs "0 | 1 => text.trim" "0 => text.trim"
m nowrap-short $C/src/doc/text_breaks.rs "word_break != 1 && !is_item" "word_break != 1 && (!is_item || ws == 1)"
m breakall $C/src/doc/text_breaks.rs "ws <= 1 && node.computed.inherited.word_break != 1 && !is_item" "ws <= 1 && !is_item"
m emptyline $C/src/doc/host_content.rs "if runs.is_empty() {" "if false {"
m frame-always $C/src/doc/animation.rs "if (*node).applied.text_meta != Some(meta) {" "if true {"
m frame-never $C/src/doc/animation.rs "if (*node).applied.text_meta != Some(meta) {" "if false {"
git status --short
