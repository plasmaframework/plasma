# Buttons, switches, tabs and accordions

Plasma can enhance existing HTML with an optional [browser module](runtime/controls.blood). It has no third-party imports. The page decides when to load it. A plain form can still submit a checkbox before the module arrives.

Use the separate [dialog module](DIALOGS.md) for modal and non-modal panels and [listbox module](LISTBOX.md) for keyboard selection. Each module works independently.

Register `router.add("GET", "/controls.js", "controls")`. In the matching handler return `req.controls_script()` to enable compression and revalidation. The [complete test app](tests/controls.blood.in) shows the route on a concurrent server.

## Keep a form usable during startup

```html
<form method="post" action="/alerts">
  <label><input type="checkbox" name="updates" value="daily"
                data-plasma-ui="toggle"> Daily updates</label>
  <button type="submit" data-plasma-ui="button">Save</button>
</form>
<script type="module">
  import { mount, onToggleChange } from '/controls.js'
  const form = document.querySelector('form')
  const widgets = mount(form)
  const stop = onToggleChange(form, event => {
    form.dataset.frequency = event.checked ? 'daily' : 'off'
  })
  // When removing this view, call stop() and destroy its controllers.
  function dispose() {
    stop()
    for (const control of widgets.values()) control.destroy()
  }
</script>
```

`mount(container)` finds marked descendants and returns a `Map` from each element to its controller. Calling it again gives back the current owners. For a frame, call `dispose` from the component’s cleanup hook. The module does not watch the page for new roots. It does watch for new panels inside mounted groups.

Individual functions accept an element and an optional settings object. Use `update(changes)` to change a setting and `destroy()` to remove the listeners. Mounting a replacement controller on the same element retires the previous one. Destroy leaves the last rendered attributes in place.

- `button(element, options)` works with a button, a link or a focusable custom button. Native activation stays with the browser. On a custom button, Enter activates on keydown, Space on keyup. Use `disabled` to block activation and `focusableWhenDisabled` to retain focus. Set `type="button"` on form controls that do not submit.
- `toggle(element, options)` adds the switch role. Prefer a labelled checkbox for forms. It retains an early user edit unless given a starting value. A button or span can expose the switch state but will not contribute a form field. Pass `defaultChecked` for an initial choice or `checked` for application-controlled state. Use `onCheckedChange(next)` to handle a request and `update({ checked: next })` to accept it. An input can receive `name`, `value`, `form`, `required` and `inputRef(node, signal)`. The signal aborts on disposal.

## Connect a tab to a panel

```html
<section data-plasma-ui="tabs">
  <nav role="tablist" aria-label="Notebook">
    <button type="button" role="tab" id="tab-notes" aria-controls="notes"
            aria-selected="true" data-key="notes">Notes</button>
    <button type="button" role="tab" id="tab-files" aria-controls="files"
            aria-selected="false" data-key="files" tabindex="-1">Files</button>
  </nav>
  <article id="notes" role="tabpanel" aria-labelledby="tab-notes">Draft</article>
  <article id="files" role="tabpanel" aria-labelledby="tab-files" hidden inert>Uploads</article>
</section>
```

Mount the containing view or call `tabs(section)`. Give each trigger a unique `data-key` inside the group and give each ID a unique value across the document. A tab and its panel refer to one another. Arrow keys wrap and skip disabled items. Home and End jump to the first and last available items. Use `defaultActiveTab` or `activeTab` with `onActiveTabChange` to manage selection.

## Expand a section

```html
<section data-plasma-ui="accordion" data-type="multiple">
  <article>
    <button type="button" id="label-summary" data-key="summary"
            aria-expanded="false" aria-controls="summary">Summary</button>
    <aside id="summary" aria-labelledby="label-summary">Show the latest edits.</aside>
  </article>
</section>
<style>
  [data-plasma-ui="accordion"] [aria-hidden="true"][data-state="closed"] {
    display: none
  }
</style>
```

Call `accordion(section)` or use `mount`. Closed panels are inert and have `aria-hidden="true"`. CSS controls their appearance. To start with open sections, set `data-open` to a JSON array of keys. For `type: 'single'` the controller accepts a string or `null`. For `type: 'multiple'` it accepts an array. Pass the choice in `defaultValue` or use `value` with `onValueChange`. Set `collapsible: false` to keep a selected item open in single mode. Up, Down, Home and End move focus. Enter or Space toggles the focused button. Place each item inside its own wrapper.

## Events and scope

`onToggleChange`, `onTabsChange` and `onAccordionChange` subscribe to bubbling change events. Each returns a stop function. A handler gets the event and an abort signal. A later invocation cancels the previous signal. Stopping the subscription or aborting the optional owner signal cancels the active invocation. The events carry `checked`, `activeTab` and `previousActiveTab`, or `value`, `itemValue` and `accordionType` respectively.

The [browser comparison](tests/controls.py) checks 158 observations in each of three engines against four installed `@remix-run/ui@0.16.0` modules. It covers explicit HTML, activation, focus, submitted fields, disabled and read-only states, active and previous choices, events and controlled updates. It also checks both implicit and explicit form button types. Disposal, early edits, nested groups and late panel insertion have additional Plasma checks.

Plasma uses DOM controllers and authored markup. The test excludes Remix component mixins, context APIs, server rendering and automatic ID generation. Other UI controls remain outside this comparison.
