# glyph-nitor

Neon text and frame effects for the web. Letters light up tube by tube with a stutter, flicker when the pointer knocks them, and fault now and then while idle.

**Live demo:** [pmcintosh.com](https://pmcintosh.com)

- Zero runtime dependencies, ESM only, with type declarations.
- Progressive enhancement: your text stays in the HTML, and the effect only enhances it.
- Accessible by default: screen readers get the plain text, reduced motion is respected, and flicker stays within WCAG 2.3.1.
- One shared animation loop for every effect, which pauses when the tab is hidden or an element is off-screen.

## Install

```sh
npm install glyph-nitor
```

## Usage

```html
<h1 id="name">Paul McIntosh</h1>
```

```js
import { neonText } from 'glyph-nitor';

const sign = neonText(document.getElementById('name'), { color: '#FF3EA5' });
await sign.ignite();
```

Style the element so it already looks lit without JavaScript. Nitor then takes over the colour and glow of each letter.

## API

### `neonText(el, options?)`

Splits the text of `el` into letters and returns a controller. The letters start lit.

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `color` | `string` | `'#FF3EA5'` | Glow colour of the tube. |
| `litColor` | `string` | `'#FFE9F4'` | Letter colour when lit. |
| `offColor` | `string` | `'#3D2A52'` | Letter colour when unlit. |
| `delay` | `number` | `440` | Milliseconds from `ignite()` until the first letter starts. |
| `stagger` | `number` | `110` | Milliseconds between the starts of neighbouring characters. |
| `knockOnHover` | `boolean` | `true` | Flicker a letter when the pointer enters it. |
| `faults` | `boolean` | `true` | Let the element take part in random idle faults (one per page every 2.5 to 6.5 s). |

| Controller method | Description |
| --- | --- |
| `ignite(): Promise<void>` | Turns every letter off, then lights them one by one. Resolves when all are lit. |
| `knock(index?): void` | Flickers one letter for about half a second (a random one if `index` is omitted). |
| `destroy(): void` | Stops every effect, removes all listeners and observers, and restores the original content. |

## Accessibility

- **Screen readers.** The original text is kept in a visually hidden span. The split letters are `aria-hidden`, so the text is read as a word, not letter by letter.
- **Reduced motion.** With `prefers-reduced-motion: reduce`, text shows its final lit state with no stutter, knocks or faults. Nitor follows the setting if it changes while the page is open.
- **Flashing (WCAG 2.3.1).** An element whose area within any 341 × 256 px block is a quarter of that block or more never changes state more than six times in a second, which is three flashes. Smaller elements fall under the small-area exception and keep a faster rhythm. Size is measured each time an effect starts.
- **No JavaScript.** Nothing is hidden before the script runs, so the page reads correctly without it.

## License

[MIT](LICENSE)
