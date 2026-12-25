import row1176 from '../1176/row.mjs';

export default {
  title: 'the count of #1177 against the main of today and the one of its row',
  // Four sides, so this folder is only built and counted, never timed.
  sides: {
    main: '9ef82939445bf0dd65621b7e85633c7ddb1a0d46',
    pr1177: 'b1204245a24d7efcb1ee1409e117226b0ac311ee', // with that main merged
    mainThen: '99f3771b9af16c2cfb6a013ed5c940d4a919a118',
    pr1177Then: 'b38d14876b8cebae311e1082679ac8f5e581d298', // of the timed row
  },
  decides: ['rows-100', 'rows-1000', 'allocations-100', 'allocations-1000'],
  elseCounted: ['rows-100', 'rows-1000', 'allocations-100', 'allocations-1000'],
  countExpected: row1176.countExpected,
  countPatch: row1176.countPatch,
};
