export default {
  targets: ['web', 'ios', 'mac', 'android', 'windows'],
  fonts: ['geist-mono'],
  // Bake Corpus Sans is the repository's merged subset of these four OFL faces.
  notices: ['notosanskr', 'notosanssc', 'notosansarabic', 'notoemoji'].map((name) => ({
    name,
    license: 'OFL-1.1',
    file: `../../../native/rust/crates/bake-text/corpus/fonts/${name}-OFL.txt`,
  })),
};
