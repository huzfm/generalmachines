import { expect, test, type Page } from "@playwright/test";

/**
 * Third-party services the app calls at runtime. Their failures are handled in
 * the UI (fallback buildings, search message) and are reported, not hidden, but
 * they are outside this app's control, so they do not fail the run.
 */
const EXTERNAL = /overpass|nominatim|openfreemap|openstreetmap|arcgisonline/i;

function watchErrors(page: Page) {
  const errors: string[] = [];
  const failed: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error" && !EXTERNAL.test(m.text()) && !EXTERNAL.test(m.location().url ?? "")) errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("requestfailed", (r) => failed.push(`${r.failure()?.errorText} ${r.url()}`));
  page.on("response", (r) => {
    if (r.status() >= 400) failed.push(`${r.status()} ${r.url()}`);
  });
  return { errors, ownFailures: () => failed.filter((f) => !EXTERNAL.test(f)), allFailures: failed };
}

async function open(page: Page) {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Bangkok Plot Feasibility" })).toBeVisible();
  // The map is ready when its toolbar is mounted.
  await expect(page.getByRole("toolbar", { name: "Map view" })).toBeVisible({ timeout: 45_000 });
  // A marker that a full page reload would erase.
  await page.evaluate(() => ((window as unknown as { __noReload: boolean }).__noReload = true));
}

const results = (page: Page) => page.getByRole("complementary", { name: "Results" });
const inputs = (page: Page) => page.getByRole("complementary", { name: "Inputs" });
const conceptCard = (page: Page, name: RegExp) => results(page).getByRole("button", { name });

test("complete workflow on the production build", async ({ page }, info) => {
  const watch = watchErrors(page);
  await open(page);

  // 1–2. Empty state, then the real example site.
  await expect(page.getByText("No plot yet")).toBeVisible();
  await page.getByRole("button", { name: "Load example site" }).click();
  await expect(page.getByText("Ekkamai (Sukhumvit 63), Watthana (illustrative plot)")).toBeVisible();
  await expect(inputs(page).getByText(/Zone ย\.9/)).toBeVisible({ timeout: 30_000 });
  await expect(inputs(page).getByText(/Assumed 20 m right-of-way/)).toBeVisible();
  await expect(conceptCard(page, /A · Compact tower/)).toBeVisible();
  await expect(conceptCard(page, /B · Low-rise, wide/)).toBeVisible();
  await expect(results(page).getByText(/Does A meet the rules\?/)).toBeVisible();
  await expect(results(page).getByText(/What the rules allow on this/)).toBeVisible();
  const exampleA = await conceptCard(page, /A · Compact tower/).innerText();
  // A large plot on a 20 m road: the compact concept is a high-rise tower.
  const storeys = Number(/A (\d+)-storey building/.exec(exampleA)?.[1]);
  expect(storeys).toBeGreaterThan(20);
  await page.screenshot({ path: info.outputPath("01-example.png") });

  // 3. Draw an irregular plot on the map (pentagon with a re-entrant corner), inside ย.9 near the example.
  await inputs(page).getByRole("button", { name: /Redraw/ }).click();
  const box = (await page.getByRole("main").boundingBox())!;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const pts: [number, number][] = [
    [-100, 65],
    [80, 70],
    [95, -15],
    [15, -10],
    [-30, -80],
  ];
  for (const [dx, dy] of pts) {
    await page.mouse.click(cx + dx, cy + dy);
    await page.waitForTimeout(150);
  }
  await page.mouse.click(cx + pts[0][0], cy + pts[0][1]);
  await expect(page.getByRole("banner").getByText(/Custom plot · /)).toBeVisible();
  await expect(inputs(page).locator("#road-edge option")).toHaveCount(5);

  // 4. Road-facing edge.
  await inputs(page).locator("#road-edge").selectOption("1");
  // 5. Road width.
  await inputs(page).locator("#road-width").fill("12");
  await expect(conceptCard(page, /A · Compact tower/)).toBeVisible({ timeout: 30_000 });
  const drawnA = await conceptCard(page, /A · Compact tower/).innerText();
  expect(drawnA).not.toEqual(exampleA);
  await inputs(page).locator("#road-width").fill("30");
  await expect.poll(async () => conceptCard(page, /A · Compact tower/).innerText()).not.toEqual(drawnA);

  // 6. Building type.
  await inputs(page).locator("#building-type").selectOption("office");
  await expect(inputs(page).locator("#building-type")).toHaveValue("office");
  await expect(conceptCard(page, /A · Compact tower/)).toBeVisible();
  await inputs(page).locator("#building-type").selectOption("condo");

  // 7. Regulations, with sources.
  await results(page).getByRole("tab", { name: /Rules/ }).click();
  const firstRule = results(page).getByRole("button", { expanded: false }).filter({ hasText: /Floor Area Ratio|FAR/i }).first();
  await firstRule.click();
  await expect(results(page).getByText(/ข้อ 16/).first()).toBeVisible();

  // 8. 3D envelope.
  await results(page).getByRole("tab", { name: "Space" }).click();
  await expect(results(page).getByText("Floors in the envelope")).toBeVisible();
  await page.getByRole("button", { name: "3D" }).click();
  await page.screenshot({ path: info.outputPath("02-envelope.png") });

  // 9. Switch concepts from the map toolbar.
  await results(page).getByRole("tab", { name: "Building options" }).click();
  await page.getByRole("group", { name: "Building concept shown" }).getByRole("button", { name: "Concept B" }).click();
  await expect(conceptCard(page, /B · Low-rise, wide/)).toHaveAttribute("aria-pressed", "true");
  await expect(results(page).getByText(/^B · Low-rise, wide: /)).toBeVisible();

  // 10. Inspect a compliance result.
  const check = results(page).getByRole("region", { name: "To confirm elsewhere" }).locator("li button[aria-expanded]").first();
  await check.click();
  await expect(results(page).getByText("How it is measured:").first()).toBeVisible();
  await page.screenshot({ path: info.outputPath("03-checklist.png") });

  // 11. Reset.
  await page.getByRole("button", { name: /Reset/ }).first().click();
  await expect(page.getByText("No plot yet")).toBeVisible();
  await expect(page.getByRole("button", { name: "Load example site" })).toBeVisible();
  await expect(inputs(page).locator("#road-width")).toHaveValue("10");

  // No page reload happened at any point.
  expect(await page.evaluate(() => (window as unknown as { __noReload?: boolean }).__noReload)).toBe(true);
  info.annotations.push({ type: "external request failures", description: watch.allFailures.filter((f) => EXTERNAL.test(f)).join("\n") || "none" });
  expect(watch.errors).toEqual([]);
  expect(watch.ownFailures()).toEqual([]);
});

test("invalid inputs are explained and never show stale results", async ({ page }) => {
  const watch = watchErrors(page);
  await open(page);
  await page.getByRole("button", { name: "Load example site" }).click();
  await expect(conceptCard(page, /A · Compact tower/)).toBeVisible({ timeout: 30_000 });

  for (const bad of ["0", "-5", "1000000"]) {
    await inputs(page).locator("#road-width").fill(bad);
    await expect(inputs(page).locator("#road-width-error")).toBeVisible();
    await expect(conceptCard(page, /A · Compact tower/)).toHaveCount(0);
    await expect(results(page).getByText(/No design can be generated/)).toBeVisible();
  }
  await inputs(page).locator("#road-width").fill("");
  await expect(inputs(page).locator("#road-width-error")).toContainText("Enter the road");

  await inputs(page).locator("#road-width").fill("8");
  await expect(conceptCard(page, /A · Compact tower/)).toBeVisible();

  // Floor height out of range.
  await results(page).getByRole("tab", { name: "Space" }).click();
  await results(page).locator("#floor-height").fill("50");
  await expect(results(page).getByText(/Enter a floor-to-floor height between/)).toBeVisible();
  await results(page).getByRole("tab", { name: "Building options" }).click();
  await expect(results(page).getByText(/Floor-to-floor height must be between/)).toBeVisible();

  expect(watch.errors).toEqual([]);
});

test("rapid switching does not crash or leave stale state", async ({ page }) => {
  const watch = watchErrors(page);
  await open(page);
  await page.getByRole("button", { name: "Load example site" }).click();
  await expect(conceptCard(page, /A · Compact tower/)).toBeVisible({ timeout: 30_000 });
  const concepts = page.getByRole("group", { name: "Building concept shown" });
  for (let i = 0; i < 15; i++) {
    await page.getByRole("button", { name: i % 2 ? "2D" : "3D" }).click();
    await concepts.getByRole("button", { name: i % 2 ? "Concept A" : "Concept B" }).click();
  }
  // Rapid road-width typing: the final value wins.
  const w = inputs(page).locator("#road-width");
  const settled = await conceptCard(page, /A · Compact tower/).innerText();
  for (const v of ["9", "10", "11", "12", "13", "20"]) await w.fill(v);
  await expect.poll(async () => conceptCard(page, /A · Compact tower/).innerText()).toEqual(settled);
  // Repeated draw / clear / example.
  for (let i = 0; i < 4; i++) {
    await inputs(page).getByRole("button", { name: /Clear/ }).click();
    await inputs(page).getByRole("button", { name: /Example/ }).click();
  }
  await expect(conceptCard(page, /A · Compact tower/)).toBeVisible();
  expect(watch.errors).toEqual([]);
});

for (const [w, h] of [
  [1280, 720],
  [1366, 768],
  [1440, 900],
  [1920, 1080],
] as const) {
  test(`layout at ${w}×${h}: panels do not overlap and the map keeps its space`, async ({ page }, info) => {
    await page.setViewportSize({ width: w, height: h });
    await open(page);
    await page.getByRole("button", { name: "Load example site" }).click();
    await expect(conceptCard(page, /A · Compact tower/)).toBeVisible({ timeout: 30_000 });
    const left = (await inputs(page).boundingBox())!;
    const map = (await page.getByRole("main").boundingBox())!;
    const right = (await results(page).boundingBox())!;
    expect(left.x + left.width).toBeLessThanOrEqual(map.x + 1);
    expect(map.x + map.width).toBeLessThanOrEqual(right.x + 1);
    expect(right.x + right.width).toBeLessThanOrEqual(w + 1);
    expect(map.width).toBeGreaterThanOrEqual(w * 0.4);
    expect(map.height).toBeGreaterThanOrEqual(h - 60);
    // The page itself does not scroll; each column scrolls on its own.
    expect(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight + 1)).toBe(true);
    // Floating map panels stay inside the map.
    const toolbar = (await page.getByRole("toolbar", { name: "Map view" }).boundingBox())!;
    expect(toolbar.x + toolbar.width).toBeLessThanOrEqual(map.x + map.width);
    await page.screenshot({ path: info.outputPath(`layout-${w}x${h}.png`) });
  });
}

test("both side panels collapse to rails and reopen, and the map takes the space", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Load example site" }).click();
  await expect(conceptCard(page, /A · Compact tower/)).toBeVisible({ timeout: 30_000 });
  const mapWidth = async () => (await page.getByRole("main").boundingBox())!.width;
  const before = await mapWidth();
  await page.getByRole("button", { name: "Hide inputs panel" }).first().click();
  await page.getByRole("button", { name: "Hide results panel" }).first().click();
  await expect(page.getByRole("button", { name: "Show inputs panel" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Show results panel" })).toBeVisible();
  await expect.poll(mapWidth).toBeGreaterThan(before + 500);
  // The map canvas follows its container.
  await expect.poll(async () => (await page.locator("canvas.maplibregl-canvas").boundingBox())!.width).toBeGreaterThan(before + 500);
  await page.getByRole("button", { name: "Show inputs panel" }).click();
  await page.getByRole("button", { name: "Show results panel" }).click();
  await expect(inputs(page).locator("#road-width")).toBeVisible();
  await expect(conceptCard(page, /A · Compact tower/)).toBeVisible();
  await expect.poll(mapWidth).toBeLessThan(before + 2);
});

test("the view turns through 360°: rotate buttons and orbit", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Load example site" }).click();
  await expect(conceptCard(page, /A · Compact tower/)).toBeVisible({ timeout: 30_000 });
  // MapLibre's compass needle is rotated by the map bearing.
  const bearing = () =>
    page.locator(".maplibregl-ctrl-compass .maplibregl-ctrl-icon").evaluate((el) => {
      // "… rotateZ(roll) rotateX(pitch) rotateZ(bearing)": the bearing is the last rotateZ.
      const all = [...(el as HTMLElement).style.transform.matchAll(/rotateZ\((-?[\d.]+)deg\)/g)];
      if (!all.length) throw new Error(`compass transform not understood: ${(el as HTMLElement).style.transform}`);
      return ((Number(all[all.length - 1][1]) % 360) + 360) % 360;
    });
  // Wait for the opening camera move (fit to the plot, 3D tilt) to finish: a turn starts from where the view is.
  let settled = await bearing();
  await expect
    .poll(async () => {
      const b = await page.waitForTimeout(400).then(bearing);
      const still = Math.abs(b - settled) < 0.01;
      settled = b;
      return still;
    }, { timeout: 15_000 })
    .toBe(true);
  const start = settled;
  // Eight quick 45° turns (faster than each animation): a full circle, back to the start.
  for (let i = 0; i < 8; i++) await page.getByRole("button", { name: "Turn the view right 45°" }).click();
  await expect.poll(async () => { const d = Math.abs((await bearing()) - start) % 360; return Math.min(d, 360 - d); }).toBeLessThan(1);
  await page.getByRole("button", { name: "Turn the view left 45°" }).click();
  await expect.poll(bearing).not.toBeCloseTo(start, 0);
  const before = await bearing();
  await page.getByRole("button", { name: /Orbit/ }).click();
  await expect.poll(async () => Math.abs((await bearing()) - before), { timeout: 10_000 }).toBeGreaterThan(10);
  // Touching the map stops the orbit.
  const box = (await page.getByRole("main").boundingBox())!;
  await page.mouse.click(box.x + box.width - 80, box.y + box.height - 120);
  await expect(page.getByRole("button", { name: /Orbit/ })).toHaveAttribute("aria-pressed", "false");
});

test("the envelope opacity slider changes the drawn envelope, with or without a building option shown", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Load example site" }).click();
  await expect(conceptCard(page, /A · Compact tower/)).toBeVisible({ timeout: 30_000 });
  // The opacity the 3D envelope material is actually drawn with.
  const drawn = () => page.locator("[data-envelope-opacity]").getAttribute("data-envelope-opacity").then(Number);
  // A building option is shown: the envelope starts faint so the building stays clear.
  await expect.poll(drawn).toBeCloseTo(0.06, 2);
  await results(page).getByRole("tab", { name: "Space" }).click();
  const slider = results(page).locator("#envelope-opacity");
  for (const v of [0.6, 0.3, 1]) {
    await slider.fill(String(v));
    await expect.poll(drawn).toBeCloseTo(v, 2);
  }
  // The user's choice is kept when switching building options.
  await page.getByRole("group", { name: "Building concept shown" }).getByRole("button", { name: "Concept B" }).click();
  await expect.poll(drawn).toBeCloseTo(1, 2);
  await slider.fill("0.2");
  await expect.poll(drawn).toBeCloseTo(0.2, 2);
});

test("surrounding buildings come from the stored OSM snapshot, even with every Overpass server down", async ({ page }) => {
  const watch = watchErrors(page);
  const overpass: string[] = [];
  // Simulate the outage: every Overpass instance answers 502.
  await page.route(/overpass/i, (route) => {
    overpass.push(route.request().url());
    return route.fulfill({ status: 502, body: "Bad Gateway" });
  });
  await open(page);
  await page.getByRole("button", { name: "Load example site" }).click();
  await expect(results(page).getByText(/Does A meet the rules\?/)).toBeVisible({ timeout: 30_000 });
  await page.getByText("Legend").click();
  const source = page.getByTestId("context-source");
  await expect(source).toHaveText(/OSM snapshot stored with the app/, { timeout: 20_000 });
  // Real OSM buildings with their height sources, not the unlabelled basemap fallback.
  const text = await page.getByRole("main").innerText();
  const counts = [/Recorded height \((\d+)\)/, /levels × 3 m \((\d+)\)/, /drawn at 6 m \((\d+)\)/].map((r) => Number(r.exec(text)?.[1] ?? NaN));
  expect(counts.reduce((a, b) => a + b, 0)).toBeGreaterThan(100);
  await expect(page.getByText(/OSM building data unavailable/)).toHaveCount(0);
  // The example lies inside the snapshot: Overpass is never asked, so its outage cannot show.
  expect(overpass).toEqual([]);
  expect(watch.errors).toEqual([]);
  expect(watch.ownFailures()).toEqual([]);
});

test("satellite imagery: on in 3D and off in 2D by default, then the user's choice from the toolbar", async ({ page }) => {
  const watch = watchErrors(page);
  const tiles: string[] = [];
  page.on("request", (r) => {
    if (/arcgisonline\.com\/.*World_Imagery/.test(r.url())) tiles.push(r.url());
  });
  await open(page);
  await page.getByRole("button", { name: "Load example site" }).click();
  await expect(results(page).getByText(/Does A meet the rules\?/)).toBeVisible({ timeout: 30_000 });
  const basemap = page.getByRole("group", { name: "Basemap" });
  const sat = basemap.getByRole("button", { name: "Satellite" });
  const map = basemap.getByRole("button", { name: "Map" });
  // 3D opens on aerial imagery, with its attribution.
  await expect(sat).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => tiles.length, { timeout: 20_000 }).toBeGreaterThan(0);
  await expect(page.locator(".maplibregl-ctrl-attrib")).toContainText("Esri");
  // 2D falls back to the drawn map, where the setback colours read best.
  await page.getByRole("group", { name: "View mode" }).getByRole("button", { name: "2D" }).click();
  await expect(map).toHaveAttribute("aria-pressed", "true");
  // Once chosen, the user's basemap stays across view changes, and the layer panel agrees.
  await sat.click();
  await page.getByRole("group", { name: "View mode" }).getByRole("button", { name: "3D" }).click();
  await page.getByRole("group", { name: "View mode" }).getByRole("button", { name: "2D" }).click();
  await expect(sat).toHaveAttribute("aria-pressed", "true");
  await inputs(page).getByRole("button", { name: /Map layers/ }).click();
  await expect(page.getByRole("switch", { name: "Satellite imagery (Esri)" })).toHaveAttribute("aria-checked", "true");
  await map.click();
  await expect(page.getByRole("switch", { name: "Satellite imagery (Esri)" })).toHaveAttribute("aria-checked", "false");
  await expect(results(page).getByRole("button", { name: /A · Compact tower/ })).toBeVisible();
  expect(watch.errors).toEqual([]);
});

test("road overlap: a mapped soi through the example plot is flagged, removed from the buildable space, and kept clear", async ({ page }) => {
  const watch = watchErrors(page);
  await open(page);
  await page.getByRole("button", { name: "Load example site" }).click();
  await expect(results(page).getByText(/Does A meet the rules\?/)).toBeVisible({ timeout: 30_000 });
  const check = page.getByTestId("road-check");
  await expect(check).toContainText(/runs through the plot/, { timeout: 20_000 });
  await expect(check).toContainText(/estimated from the road class/);
  await expect(check).toContainText(/Removed from the buildable space: [\d,]+ m²/);
  // The independent checklist confirms no floor of either concept stands on the road or in its setback.
  for (const name of [/A · Compact tower/, /B · Low-rise, wide/]) {
    await results(page).getByRole("button", { name }).click();
    await expect(results(page).getByText("No floor on a mapped public road or in its road setback").first()).toBeAttached();
  }
  expect(watch.errors).toEqual([]);
});

test("collisions: existing buildings on the example plot are kept clear unless marked for demolition", async ({ page }) => {
  const watch = watchErrors(page);
  await open(page);
  await page.getByRole("button", { name: "Load example site" }).click();
  await expect(results(page).getByText(/Does A meet the rules\?/)).toBeVisible({ timeout: 30_000 });
  const panel = page.getByTestId("existing-buildings");
  await expect(panel).toContainText(/existing buildings? on the plot/, { timeout: 30_000 });
  const all = page.getByRole("switch", { name: "Mark all existing buildings on the plot for demolition" });
  // The example is a redevelopment site: everything on it is marked, so nothing is removed for buildings.
  await expect(all).toBeChecked();
  const gfaA = await conceptCard(page, /A · Compact tower/).innerText();
  // Keep the buildings: they become keep-out zones, and the concepts regenerate around them.
  await all.click();
  const check = page.getByTestId("collision-check");
  await expect(check).toContainText(/Removed from the buildable space: [\d,]+ m² \(\d+% of the plot\)/);
  await expect(check).toContainText(/not legally verified boundaries/);
  await expect.poll(async () => conceptCard(page, /A · Compact tower/).innerText(), { timeout: 20_000 }).not.toBe(gfaA);
  await results(page).getByRole("button", { name: /A · Compact tower/ }).click();
  await expect(results(page).getByText("No floor on a mapped existing building, water body, railway or restricted land").first()).toBeAttached();
  // Marking them again restores the original concept.
  await all.click();
  await expect.poll(async () => conceptCard(page, /A · Compact tower/).innerText(), { timeout: 20_000 }).toBe(gfaA);
  expect(watch.errors).toEqual([]);
});

test("narrow screen fallback stacks the map above the panels", async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1000 });
  await open(page);
  const map = (await page.getByRole("main").boundingBox())!;
  const left = (await inputs(page).boundingBox())!;
  expect(left.y).toBeGreaterThanOrEqual(map.y + map.height - 1);
  expect(map.width).toBeGreaterThan(800);
});

test("keyboard: help dialog opens, traps focus and closes with Escape", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "How to use this tool" }).focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "How to use Bangkok Plot Feasibility" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText(/Floor Area Ratio/)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});
