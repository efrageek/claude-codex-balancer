import { expect, mock, test } from 'claude-code/testing'

for (const surface of ['terminal', 'desktop'] as const) {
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
