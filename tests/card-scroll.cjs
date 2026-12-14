// Install playwright and its Chromium browser, then run node tests/card-scroll.cjs.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

async function check(browser, mobile) {
  const page = await browser.newPage({
    viewport: { width: mobile ? 390 : 1000, height: 844 },
    isMobile: mobile, hasTouch: mobile
  });
  page.setDefaultTimeout(4000);
  await page.route('http://localhost/**', route => route.fulfill({
    contentType: 'text/html',
    body: '<meta name="viewport" content="width=device-width"><div id="panel" style="height:550px;overflow:auto"></div>'
  }));
  await page.goto('http://localhost/');
  await page.addScriptTag({ path: path.resolve(__dirname,
    '../custom_components/irrigation_schedule/frontend/irrigation-schedule-card.js') });
  await page.evaluate(() => {
    const valves = ['switch.a', 'switch.b'].map(entity => ({ entity, name: entity }));
    const schedules = Array.from({ length: 8 }, (_, i) => {
      const id = 'garden' + i;
      return { ...createSchedule({ id, title: id, enabled: true, days: ['monday'],
        zones: ['switch.a'], from: '07:23', to: '08:47' }), id };
    });
    const card = document.createElement('irrigation-schedule-integration-card');
    card.setConfig({});
    card.hass = {
      states: {}, user: { is_admin: true }, language: 'pl',
      async callWS(request) {
        switch (request.type) {
          case 'irrigation_schedule/config': return { entry_id: 'test', valves };
          case 'schedule/list': return structuredClone(schedules);
          case 'config/entity_registry/list': return schedules.map(({ id }) =>
            ({ platform: 'schedule', unique_id: id, entity_id: 'schedule.irrigation_' + id }));
          case 'schedule/update':
            Object.assign(schedules.find(s => s.id === request.schedule_id), request);
            return;
          case 'schedule/create':
            schedules.push({ ...request, id: 'new' });
            return;
          default: throw Error(request.type);
        }
      }
    };
    document.querySelector('#panel').append(card);
  });

  const panel = page.locator('#panel');
  async function press(selector) {
    const button = page.locator(selector);
    // Position the button before measuring so the driver's own scrolling is excluded.
    await button.evaluate(el => {
      const box = document.querySelector('#panel');
      box.scrollTop += el.getBoundingClientRect().top - box.getBoundingClientRect().top - 220;
    });
    const before = await panel.evaluate(el => el.scrollTop);
    assert.ok(before > 0, selector);
    if (mobile) await button.tap();
    else await button.click();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const [after, max] = await panel.evaluate(el => [el.scrollTop, el.scrollHeight - el.clientHeight]);
    assert.equal(after, Math.min(before, max), selector);
  }
  async function wheels(values) {
    assert.deepEqual(await page.locator('.wheel .list').evaluateAll(lists =>
      lists.map(el => el.scrollTop / 36)), values);
  }
  await press('[data-edit="garden7"]');
  await wheels([7, 23, 8, 47]);
  await press('[data-time="from"] .wheel[data-part="hour"] [data-value="6"]');
  await press('[data-time="from"] .wheel[data-part="minute"] [data-value="24"]');
  await wheels([6, 24, 8, 47]);
  await press('[data-day="tuesday"]');
  await press('[data-zone="switch.b"]');
  await press('[data-action="save"]');
  await press('[data-edit="garden7"]');
  const rule = await panel.evaluate(el => el.firstElementChild._editing.entry.rule);
  assert.equal(rule.from, '06:24');
  assert.ok(rule.days.includes('tuesday') && rule.zones.includes('switch.b'));
  await press('[data-action="cancel"]');
  await press('[data-action="add-form"]');
  await wheels([12, 0, 13, 0]);
  await press('[data-action="save"]');
  assert.equal(await page.locator('[data-edit]').count(), 9);
  console.log('PASS', mobile ? 'mobile touch' : 'desktop');
  await page.close();
}

(async () => {
  const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL });
  try {
    for (const mobile of [false, true]) await check(browser, mobile);
  } finally {
    await browser.close();
  }
})();
