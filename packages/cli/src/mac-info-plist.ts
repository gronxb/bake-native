const xml = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

export function macInfoPlist(strings: Readonly<Record<string, string>>, showInTaskbar: boolean) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>${Object.entries(strings)
    .map(([key, value]) => `<key>${key}</key><string>${xml(value)}</string>`)
    .join('')}${showInTaskbar ? '' : '<key>LSUIElement</key><true/>'}</dict></plist>
`;
}
