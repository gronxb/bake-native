//! Collects what a test finds wrong, so one wrong line does not hide the next ones.

/// Fails its test at the end of it with every line that was wrong.
#[derive(Default)]
pub struct AllWrong(pub Vec<String>);

impl Drop for AllWrong {
    fn drop(&mut self) {
        if self.0.is_empty() {
            return;
        }
        let all = format!("{} wrong:\n{}", self.0.len(), self.0.join("\n"));
        if std::thread::panicking() {
            eprintln!("{all}");
        } else {
            panic!("{all}");
        }
    }
}

/// As `assert_eq!`, but the test goes on.
#[macro_export]
macro_rules! same {
    ($all:ident, $got:expr, $want:expr $(,)?) => { same!($all, $got, $want, "{}", stringify!($got)) };
    ($all:ident, $got:expr, $want:expr, $($name:tt)+) => {{
        let (got, want) = ($got, $want);
        if got != want {
            $all.0.push(format!("line {}: {}: {got:?}, not {want:?}", line!(), format_args!($($name)+)));
        }
    }};
}

/// As `assert!`, but the test goes on.
#[macro_export]
macro_rules! holds {
    ($all:ident, $what:expr, $($name:tt)+) => {
        if !$what {
            $all.0.push(format!("line {}: {}", line!(), format_args!($($name)+)));
        }
    };
}
