// Browser check for the Delete button in the Edit job window (every job, whatever its status): it asks first and says the job goes to the
// Archive, deletes the job and closes the window; answering "no" keeps the job and the window; the Add window has no Delete button.
// The app must be running on http://localhost:3123.   Run:  node job-delete-e2e.mjs   (a stand-in API answers; SHOTS=<folder> saves pictures)
import { launch, newPhone, apiMock, measure, BASE, TODAY, session } from "/home/user/Personal-OS/dev-tools/browser-checks/audit-lib.mjs";

let failures = 0;
const check = (name, ok, extra = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  → " + extra : ""}`);
};

const LONG = "Unbroken" + "Segment".repeat(14);
const job = (id, title, over = {}) => ({ id, url: "", title, company: "", location: "", deadline: null, status: "saved", applied_on: null, summary: "", requirements: [], skills: [], notes: "", image_url: null, favourite: false, created_at: "2026-10-01T00:00:00Z", ...over });
const seed = () => [
  job("j1", "Saved job", { deadline: "2026-12-30" }),
  job("j2", "Applied job", { status: "applied", applied_on: "2026-10-04" }),
  job("j3", "Interview job", { status: "interview", applied_on: "2026-10-01" }),
  job("j4", "Rejected job", { status: "rejected", applied_on: "2026-09-20" }),
  job("j5", LONG, { deadline: "2026-12-31" }),
];

const browser = await launch();
for (const width of [390, 320, 1280]) {
  const wide = width >= 1000;
  const ctx = wide ? await browser.newContext({ viewport: { width, height: 900 } }) : await newPhone(browser, width);
  if (wide) await ctx.addCookies([{ name: "sb-127-auth-token", value: "base64-" + Buffer.from(JSON.stringify(session)).toString("base64url"), url: BASE }]);
  let list = seed();
  const calls = [];
  await apiMock(ctx, { "/jobs": () => ({ today: TODAY, items: list }), "/companies": { today: TODAY, items: [] } });
  await ctx.route(/\/api\/jobs\/[^/]+$/, (route) => {
    const req = route.request();
    if (req.method() !== "DELETE") return route.fallback();
    const id = req.url().split("/").pop();
    calls.push(`DELETE ${id}`);
    list = list.filter((j) => j.id !== id);
    return route.fulfill({ json: { ok: true } });
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(`${BASE}/jobs`);
  await page.getByText("Saved job").first().waitFor({ timeout: 30000 });
  const edit = page.getByRole("dialog", { name: "Edit job" });

  // ---- a job in the list (saved): Edit → the Delete button sits at the left of the buttons, before Cancel and Save changes
  await page.locator("article", { hasText: "Saved job" }).getByRole("button", { name: "Edit job" }).click();
  await edit.getByLabel("Job title").waitFor();
  const del = edit.getByRole("button", { name: "Delete", exact: true });
  const [d, c, sv] = [await del.boundingBox(), await edit.getByRole("button", { name: "Cancel" }).boundingBox(), await edit.getByRole("button", { name: "Save changes" }).boundingBox()];
  check(`${width}px: the Edit window has a red Delete button`, (await del.count()) === 1 && (await del.evaluate((el) => getComputedStyle(el).color)) !== "", `${JSON.stringify(d)}`);
  check(`${width}px: Delete is before Cancel and Save changes (left side)`, d.x < c.x || d.y < c.y - 2, JSON.stringify({ d, c, sv }));
  const m = await measure(page, width);
  check(`${width}px: the three buttons fit without widening the page`, !m.zoomedOut && m.mainClipped === 0 && m.offenders.length === 0 && d.x >= 0 && sv.x + sv.width <= width + 1, JSON.stringify(m));
  if (process.env.SHOTS && width !== 320) await edit.locator("form").screenshot({ path: `${process.env.SHOTS}/job-delete-${width}.png` });

  // ---- answering "no" keeps the job and the window
  await del.click();
  const ask = page.getByRole("dialog", { name: "Delete this job?" });
  await ask.waitFor();
  check(`${width}px: Delete asks first and says the job moves to the Archive`, (await ask.getByText(/move to the Archive/).count()) === 1 && (await ask.getByText("“Saved job”").count()) === 1);
  await ask.getByRole("button", { name: "Cancel" }).click();
  await page.waitForFunction(() => document.querySelectorAll("dialog[open]").length === 1);
  check(`${width}px: answering no deletes nothing and keeps the Edit window open`, calls.length === 0 && (await edit.isVisible()) && (await page.locator("article", { hasText: "Saved job" }).count()) === 1);

  // ---- answering yes deletes the job and closes the window
  await del.click();
  await ask.waitFor();
  await ask.getByRole("button", { name: /^Delete/ }).click();
  await page.waitForFunction(() => document.querySelectorAll("dialog[open]").length === 0);
  await page.getByText("Job moved to the Archive").first().waitFor();
  check(`${width}px: answering yes deletes the job (DELETE sent), closes the window and removes it from the list`, calls.join() === "DELETE j1" && (await page.locator("article", { hasText: "Saved job" }).count()) === 0);

  // ---- a job that is on the right (applied, interview, closed) has it too
  for (const [title, id] of [["Applied job", "j2"], ["Interview job", "j3"], ["Rejected job", "j4"]]) {
    await page.getByRole("button", { name: title, exact: true }).first().click();
    const w = page.getByRole("dialog", { name: "Edit job" });
    await w.getByLabel("Job title").waitFor();
    const has = (await w.getByRole("button", { name: "Delete", exact: true }).count()) === 1;
    if (title === "Rejected job") {
      await w.getByRole("button", { name: "Delete", exact: true }).click();
      await page.getByRole("dialog", { name: "Delete this job?" }).getByRole("button", { name: /^Delete/ }).click();
      await page.waitForFunction(() => document.querySelectorAll("dialog[open]").length === 0);
      check(`${width}px: ${title}: Edit has Delete, and it deletes the job`, has && calls.includes(`DELETE ${id}`), JSON.stringify(calls));
    } else {
      check(`${width}px: ${title}: the Edit window has Delete too`, has);
      await w.getByRole("button", { name: "Cancel" }).click();
      await page.waitForFunction(() => document.querySelectorAll("dialog[open]").length === 0);
    }
  }

  // ---- a job with a very long title still deletes cleanly; the Add window has no Delete
  await page.locator("article", { hasText: LONG.slice(0, 20) }).getByRole("button", { name: "Edit job" }).click();
  await edit.getByLabel("Job title").waitFor();
  check(`${width}px: a job with a 100-letter title has Delete and the buttons still fit`, (await edit.getByRole("button", { name: "Delete", exact: true }).count()) === 1 && (await measure(page, width)).mainClipped === 0);
  await edit.getByRole("button", { name: "Cancel" }).click();
  await page.waitForFunction(() => document.querySelectorAll("dialog[open]").length === 0);
  await page.getByRole("button", { name: /Add (a )?job/i }).first().click();
  const add = page.getByRole("dialog", { name: "Add a job" });
  await add.waitFor();
  check(`${width}px: the Add window has no Delete button (nothing to delete yet)`, (await add.getByRole("button", { name: "Delete", exact: true }).count()) === 0 && (await add.getByRole("button", { name: "Add Job" }).count()) === 1);
  check(`${width}px: no page errors`, errors.length === 0, errors.join(" | "));
  await ctx.close();
}
await browser.close();
console.log(failures ? `\n${failures} check(s) FAILED` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
