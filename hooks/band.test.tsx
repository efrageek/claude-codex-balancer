import { expect, mock, test } from 'claude-code/testing'

for (const surface of ['terminal', 'desktop'] as const) {
  test(`band promotes session picks and follows globals on ${surface}`, async ($, on) => {
    const clock = mock.clock(on, { now: 1000 })
    mock.store(on)
    on('state.get', { plugin: 'balancer', key: 'models' }, () => ({ value: { value: [{ slug: 'account-model', efforts: ['low', 'medium', 'high'] }], version: 1 } }))
    const ui = await $.ui.mount({
      plugin: 'balancer', surface, component: 'AbovePrompt',
      props: { hasSurvey: false, isWorking: false, maxRows: 20, bodyColumns: 100 } as never,
    })
    await ui.press({ key: 'mode-full' })
    expect(await ui.find({ text: 'balance·session' })).toBeTruthy()
    expect(await ui.find({ key: 'mode-set-all' })).toBeTruthy()
    expect(await ui.find({ key: 'mode-use-all' })).toBeFalsy()
    await ui.press({ key: 'mode-set-all' })
    expect(await ui.find({ text: 'balance·all' })).toBeTruthy()
    expect(await ui.find({ key: 'mode-set-all' })).toBeFalsy()
    await clock.advance(1)
    await ui.press({ key: 'mode-off' })
    expect(await ui.find({ key: 'mode-use-all' })).toBeTruthy()
    await ui.press({ key: 'mode-use-all' })
    expect(await ui.find({ text: 'balance·all' })).toBeTruthy()
    expect((await ui.find({ key: 'mode-full' }))?.props.variant).toBe('primary')

    await ui.select({ key: 'codex-effort', value: 'low' })
    expect(await ui.find({ text: '│ codex·session' })).toBeTruthy()
    expect(await ui.find({ key: 'codex-set-all' })).toBeTruthy()
    expect(await ui.find({ key: 'codex-use-all' })).toBeFalsy()
    await ui.press({ key: 'codex-set-all' })
    expect(await ui.find({ text: '│ codex·all' })).toBeTruthy()
    expect(await ui.find({ key: 'codex-set-all' })).toBeFalsy()
    await clock.advance(1)
    await ui.select({ key: 'codex-effort', value: 'medium' })
    expect(await ui.find({ key: 'codex-use-all' })).toBeTruthy()
    await ui.press({ key: 'codex-use-all' })
    expect(await ui.find({ text: '│ codex·all' })).toBeTruthy()
    expect((await ui.find({ key: 'codex-effort' }))?.props.value).toBe('low')
  })

  test(`band draws on ${surface}`, async ($, on) => {
    mock.clock(on)
    mock.store(on)
    const ui = await $.ui.mount({
      plugin: 'balancer',
      surface,
      component: 'AbovePrompt',
      props: { hasSurvey: false, isWorking: false, maxRows: 20, bodyColumns: 100 } as never,
    })
    expect(await ui.find({ key: 'mode-light' })).toBeTruthy()
    expect(await ui.find({ text: /Claude no reading/ })).toBeTruthy()
    expect(await ui.find({ text: /Codex no reading/ })).toBeTruthy()
    expect(await ui.find({ text: /No models\. Is the Codex CLI installed and logged in\?/ })).toBeTruthy()
    expect(await ui.find({ key: 'codex-model' })).toBeTruthy()
    await ui.press({ key: 'mode-full' })
    expect(await ui.find({ text: /full → codex/ })).toBeTruthy()
    await ui.press({ key: 'mode-off' })
    expect(await ui.find({ text: /off → no routing/ })).toBeTruthy()
    await ui.press({ key: 'mode-full' })
    await ui.press({ key: 'band-size' })
    expect(await ui.find({ text: /full → codex/ })).toBeFalsy()
    expect(await ui.find({ key: 'mode-light' })).toBeTruthy()
    await ui.press({ key: 'band-size' })
    expect(await ui.find({ text: /full → codex/ })).toBeTruthy()
  })

  test(`band hides the installation hint and lists only known efforts on ${surface}`, async ($, on) => {
    mock.clock(on)
    mock.store(on)
    on('state.get', { plugin: 'balancer', key: 'models' }, () => ({ value: { value: [{ slug: 'm1', efforts: ['low', 'ultra', 'persistent'] }], version: 1 } }))
    on('state.get', { plugin: 'balancer', key: 'codexModel' }, () => ({ value: { value: 'm1', version: 1 } }))
    const ui = await $.ui.mount({
      plugin: 'balancer',
      surface,
      component: 'AbovePrompt',
      props: { hasSurvey: false, isWorking: false, maxRows: 20, bodyColumns: 100 } as never,
    })
    expect(await ui.find({ text: /Codex no reading/ })).toBeTruthy()
    expect(await ui.find({ text: /Is the Codex CLI installed and logged in\?/ })).toBeFalsy()
    expect((await ui.find({ key: 'codex-effort' }))?.props.options).toEqual([{ value: 'low' }, { value: 'ultra' }])
  })
}
