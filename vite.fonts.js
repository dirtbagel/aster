// The font packages list each font twice, as .woff2 and as the older .woff. WebView2 and
// every phone browser the phone page supports read .woff2, so only that one ships.
export function woff2Only() {
  return {
    name: 'aster-woff2-only',
    enforce: 'pre',
    transform(code, id) {
      if (!id.includes('@fontsource') || !id.split('?')[0].endsWith('.css')) return null;
      return { code: code.replace(/,\s*url\([^)]*\.woff\)\s*format\(['"]woff['"]\)/g, ''), map: null };
    },
  };
}
