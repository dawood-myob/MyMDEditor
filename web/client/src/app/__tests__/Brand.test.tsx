import { render } from '@testing-library/react';
import html from '../../../index.html?raw';
import favicon from '../../../public/favicon.svg?raw';
import manifestText from '../../../public/site.webmanifest?raw';
import { BRAND } from '../../brand';
import { BrandGlyph, BrandMark } from '../Brand';

const files = import.meta.glob('../../../public/*', { query: '?inline', import: 'default', eager: true }) as Record<string, string>;

/** Width, height and colour type from the header of a PNG in public/. */
function png(name: string) {
  const url = files[`../../../public/${name}`];
  expect(url, `${name} is missing from public/`).toMatch(/^data:image\/png;base64,/);
  const bytes = Uint8Array.from(atob(url.split(',')[1]), (c) => c.charCodeAt(0));
  const view = new DataView(bytes.buffer);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

describe('brand', () => {
  it('uses the same drawing in the app and in the favicon', () => {
    const { container } = render(<svg><BrandGlyph /></svg>);
    for (const path of container.querySelectorAll('path')) expect(favicon).toContain(path.getAttribute('d'));
    expect(container.querySelectorAll('path')).toHaveLength(2);
  });

  it('only keeps moving when asked to', () => {
    const { container, rerender } = render(<BrandMark />);
    expect(container.querySelector('.brand-live')).toBeNull();
    rerender(<BrandMark live />);
    expect(container.querySelector('.brand-live')).not.toBeNull();
  });

  it('gives phones a PNG icon and a name for the home screen', () => {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    expect(doc.querySelector('link[rel="apple-touch-icon"]')?.getAttribute('href')).toBe('/apple-touch-icon.png');
    expect(png('apple-touch-icon.png')).toEqual({ width: 180, height: 180 });
    expect(doc.querySelector('meta[name="apple-mobile-web-app-title"]')?.getAttribute('content')).toBe(BRAND.name);
    expect(doc.querySelector('link[rel="manifest"]')?.getAttribute('href')).toBe('/site.webmanifest');
    const manifest = JSON.parse(manifestText) as { name: string; icons: { src: string; sizes: string }[] };
    expect(manifest.name).toBe(BRAND.name);
    for (const icon of manifest.icons) {
      const { width, height } = png(icon.src.slice(1));
      expect(`${width}x${height}`).toBe(icon.sizes);
    }
  });
});
