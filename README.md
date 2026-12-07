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

```html
<section id="work">
  <h2>Selected work</h2>
  ...
</section>
```

```js
import { neonFrame, neonText } from 'glyph-nitor';

const name = neonText(document.getElementById('name'), { color: '#FF3EA5' });
const named = name.ignite();

const work = document.getElementById('work');
neonFrame(work, { heading: work.querySelector('h2'), traceOnView: true, after: named });
```

Style each element so it already looks lit without JavaScript. Nitor then takes over the colour and glow of each letter. A framed element carries `data-nitor-frame` while its tubes are drawn, so a fallback border can be limited to `:not([data-nitor-frame])`.

### Custom elements

The same effects work in plain HTML with no script of your own. Import `glyph-nitor/elements` once to register `<nitor-text>` and `<nitor-frame>`:

```html
<h1><nitor-text id="name" ignite>Paul McIntosh</nitor-text></h1>

<nitor-frame heading trace-on-view after="name">
  <h2>Selected work</h2>
  ...
</nitor-frame>

<script type="module">
  import 'glyph-nitor/elements';
</script>
```

Each element builds its effect when it connects, removes it when it disconnects, and rebuilds it when an option attribute changes. Custom elements are inline by default, so give `nitor-frame` a block display in your CSS.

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

### `neonFrame(el, options?)`

Draws a neon tube along each edge of `el` and returns a controller. The tubes start lit. If `el` is statically positioned it becomes `position: relative`.

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `color` | `string` | `'#36F1FF'` | Glow colour of the tubes. |
| `coreColor` | `string` | `'#C9FCFF'` | Tube colour when lit. |
| `offColor` | `string` | `'#2A2148'` | Tube colour when unlit. |
| `thickness` | `number` | `3` | Tube thickness in pixels. |
| `radius` | `number` | `0` | Corner radius in pixels, so the tubes bend round the corners. Match it to your fallback border's `border-radius`. |
| `stagger` | `number` | `220` | Milliseconds between the starts of neighbouring sides. |
| `heading` | `HTMLElement \| null` | `null` | An element, usually the section heading, that lights with the top side. |
| `headingColor` | `string` | `'#E4FDFF'` | Heading colour when lit. |
| `headingOffColor` | `string` | `'#2C3B55'` | Heading colour when unlit. |
| `traceOnView` | `boolean` | `false` | Start dark and trace on once a quarter of the frame is on screen. |
| `after` | `PromiseLike<unknown>` | | With `traceOnView`, also wait for this, such as another effect's `ignite()`. |
| `hoverGlow` | `boolean` | `true` | Grow the glow while the pointer is over the frame. |
| `faults` | `boolean` | `true` | Let the frame take part in random idle faults. |

| Controller method | Description |
| --- | --- |
| `ignite(): Promise<void>` | Turns every side off, then traces them on: top, right, bottom, left. Resolves when all are lit. |
| `knock(side?): void` | Flickers one side (`'top'`, `'right'`, `'bottom'` or `'left'`; random if omitted). |
| `destroy(): void` | Stops every effect, removes the tubes and all listeners and observers, and restores the element. |

### `<nitor-text>`

Wraps `neonText`. Attributes:

| Attribute | Option | Description |
| --- | --- | --- |
| `color`, `lit-color`, `off-color` | `color`, `litColor`, `offColor` | Colours, as above. |
| `delay`, `stagger` | `delay`, `stagger` | Timings in milliseconds. |
| `no-knock` | `knockOnHover: false` | Don't flicker letters on hover. |
| `no-faults` | `faults: false` | Leave this element out of idle faults. |
| `ignite` | | Play the ignition when the element first connects. |

| Method | Description |
| --- | --- |
| `ignite(): Promise<void>` | Plays the ignition. |
| `knock(index?): void` | Flickers one letter. |
| `whenLit(): Promise<void>` | Resolves when the current ignition ends, or when the first one ends if the element has `ignite` and has not connected yet. Otherwise resolves at once. |

### `<nitor-frame>`

Wraps `neonFrame`. Attributes:

| Attribute | Option | Description |
| --- | --- | --- |
| `color`, `core-color`, `off-color` | `color`, `coreColor`, `offColor` | Colours, as above. |
| `thickness`, `radius`, `stagger` | `thickness`, `radius`, `stagger` | Tube thickness and corner radius in pixels; milliseconds between sides. |
| `heading` | `heading` | A selector for the heading inside the frame. Leave it empty to use the frame's first `h1` to `h6`. |
| `heading-color`, `heading-off-color` | `headingColor`, `headingOffColor` | Heading colours. |
| `trace-on-view` | `traceOnView: true` | Start dark and trace on once a quarter is on screen. |
| `after` | `after` | With `trace-on-view`, the id of an element to wait for, such as a `<nitor-text ignite>`. It may come later in the page. |
| `no-hover-glow` | `hoverGlow: false` | Keep the glow steady on hover. |
| `no-faults` | `faults: false` | Leave this frame out of idle faults. |

| Method | Description |
| --- | --- |
| `ignite(): Promise<void>` | Traces the frame on. |
| `knock(side?): void` | Flickers one side. |

The element classes, `NitorText` and `NitorFrame`, are exported from `glyph-nitor/elements` with `defineNitorElements()`, which registers them and is safe to call more than once.

## Accessibility

- **Screen readers.** The original text is kept in a visually hidden span. The split letters are `aria-hidden`, so the text is read as a word, not letter by letter.
- **Decorative tubes.** Frame tubes are `aria-hidden` and ignore the pointer. The framed content is left untouched.
- **Reduced motion.** With `prefers-reduced-motion: reduce`, every effect shows its final lit state with no stutter, trace, knocks or faults. The hover glow still grows, since it does not move or flash. Nitor follows the setting if it changes while the page is open.
- **Flashing (WCAG 2.3.1).** An element whose area within any 341 × 256 px block is a quarter of that block or more never changes state more than six times in a second, which is three flashes. Smaller elements fall under the small-area exception and keep a faster rhythm. Size is measured each time an effect starts.
- **No JavaScript.** Nothing is hidden before the script runs, so the page reads correctly without it.

## License

[MIT](LICENSE)
