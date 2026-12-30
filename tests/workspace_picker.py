"""Select a local file or cancel a genuine Folio picker in a browser test."""


def cancel_file(page, activate, accept, late_selection):
    # Exercise the picker itself even when selection below needs a direct
    # FileList. The promise must settle on cancellation without a write.
    with page.expect_file_chooser() as picker:
        activate()
    element = picker.value.element
    assert element.get_attribute('accept') == accept
    element.dispatch_event('cancel')
    # A later change on that same input must have no effect.
    element.set_input_files(late_selection)


def choose_file(page, activate, payload):
    if page.context.browser.browser_type.name != 'firefox':
        with page.expect_file_chooser() as picker:
            activate()
        picker.value.set_files(payload)
        return
    # With Firefox 159, Playwright's chooser dispatches cancel before
    # set_files can deliver its selection. Let the button create and click
    # its normal input, avoiding the native dialogue on this activation.
    # Supply a real FileList to that input and run its change listeners.
    picker = page.evaluate_handle("""() => {
        const proto = HTMLInputElement.prototype
        const click = proto.click
        if (Object.hasOwn(proto, 'click')) throw Error('Unexpected input click override')
        const state = {restore() { delete proto.click }}
        proto.click = function() {
            if (this.type === 'file') {
                state.restore()
                this.addEventListener('click', event => {
                    event.preventDefault()
                    state.input = this
                }, {once: true})
            }
            return click.call(this)
        }
        return state
    }""")
    try:
        activate()
        handle = page.wait_for_function('state => state.input', arg=picker)
        try:
            control = handle.as_element()
            assert control is not None
            control.set_input_files(payload)
        finally:
            handle.dispose()
    finally:
        picker.evaluate('state => state.restore()')
        picker.dispose()
