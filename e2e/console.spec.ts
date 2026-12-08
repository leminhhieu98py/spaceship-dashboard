import { expect, test } from "@playwright/test";

test("overview reconciles evidence and responds to carrier filters", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Operations overview" })).toBeVisible();
  await expect(page.getByTestId("kpi-orders")).toContainText("400");
  await expect(page.getByTestId("kpi-on-time")).toContainText("84.7%");
  await page.getByLabel("Carrier", { exact: true }).selectOption("UPS");
  await expect(page.getByTestId("kpi-orders")).toContainText("88");
  await page.getByRole("button", { name: "Reset filters" }).click();
  await expect(page.getByTestId("kpi-orders")).toContainText("400");
  const evidence = page.getByText("View monthly counts", { exact: true });
  await expect(evidence).toBeVisible();
  await evidence.click();
  await expect(page.getByRole("table", { name: "Monthly order counts" })).toContainText("75");
});

test("assistant retains a follow-up, shows evidence, and drafts a report", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Ask analytics" }).click();
  const question = page.getByRole("textbox", { name: "Question" });
  await question.fill("Show delayed orders by week in the last 3 months");
  await page.getByRole("button", { name: "Ask" , exact: true }).click();
  await expect(page.getByTestId("agent-result")).toContainText("2025-10-01");
  await question.fill("Only UPS");
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  await expect(page.getByTestId("agent-result")).toContainText("UPS");
  await page.getByRole("button", { name: "View data" }).click();
  await expect(page.getByRole("table", { name: "Underlying data" })).toBeVisible();
  const evidence = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV" }).click();
  expect((await evidence).suggestedFilename()).toBe("analysis-evidence.csv");
  await question.fill("Draft an operations report");
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Report draft" })).toBeVisible();
  const report = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download draft" }).click();
  expect((await report).suggestedFilename()).toBe("operations-report.txt");
});

test("forecast shows validation, future values, and sparse-data recovery", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Forecast" , exact: true }).click();
  await page.getByLabel("Category", { exact: true }).selectOption("CRAYON");
  await page.getByRole("button", { name: "Run forecast" }).click();
  await expect(page.getByTestId("forecast-result")).toContainText("2026-01");
  await expect(page.getByRole("heading", { name: "Validation scores" })).toBeVisible();
  await page.getByLabel("SKU", { exact: true }).fill("CRAYON-0008");
  await page.getByRole("button", { name: "Run forecast" }).click();
  await expect(page.getByTestId("forecast-result")).toContainText("Insufficient history");
});

test("assistant links sparse forecasts to the available history and does not cite missing profit", async ({ page }) => {
  await page.goto("/#ask");
  const input = page.getByRole("textbox", { name: "Question" });
  await input.fill("Forecast CRAYON-0008 for the next 4 months");
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  await expect(page.getByTestId("agent-result")).toContainText("Insufficient history");
  await page.getByRole("link", { name: "Open historical demand" }).click();
  await expect(page.getByRole("table", { name: "Historical demand" })).toBeVisible();
  await page.getByRole("link", { name: "Back to assistant" }).click();
  await input.fill("What is net profit after actual shipping costs?");
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  await expect(page.getByTestId("agent-result")).toContainText("does not include");
  await expect(page.getByTestId("agent-result").getByRole("link")).toHaveCount(0);
});

test("guided tour is dismissible and can be reopened", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Quick tour" }).click();
  await expect(page.locator(".driver-popover")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".driver-popover")).toHaveCount(0);
  await page.getByRole("button", { name: "Quick tour" }).click();
  await expect(page.locator(".driver-popover")).toBeVisible();
});

test("data preview accepts aliases and shows invalid rows without importing", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Data sources" }).click();
  const file = page.getByLabel("File", { exact: true });
  await file.setInputFiles({ name: "sample.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ rows: [{ id: "one", order_date: "2025-01-01", status: "shipped", qty: 3 }] })) });
  await page.getByRole("button", { name: "Validate file" }).click();
  await expect(page.getByTestId("input-preview")).toContainText("1 valid order");
  await file.setInputFiles({ name: "invalid.csv", mimeType: "text/csv", buffer: Buffer.from("order_id,order_date,status,quantity\n1,2025-02-30,delivered,3\n") });
  await page.getByRole("button", { name: "Validate file" }).click();
  await expect(page.getByTestId("input-preview")).toContainText("Row 1");
});

test("workspace views stay within the viewport and pages are free of runtime errors", async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  for (const route of ["Overview", "Ask analytics", "Forecast", "Data sources"]) {
    await page.getByRole("link", { name: route, exact: true }).click();
    await expect(page.getByRole("main")).toBeVisible();
    const width = await page.evaluate(() => ({
      content: document.documentElement.scrollWidth,
      viewport: document.documentElement.clientWidth,
    }));
    expect(width.content).toBeLessThanOrEqual(width.viewport);
  }
  await page.getByRole("link", { name: "Overview", exact: true }).click();
  await page.locator(".recharts-surface").first().waitFor({ state: "visible" });
  const preview = await page.screenshot({ fullPage: true, animations: "disabled", path: testInfo.outputPath("overview.png") });
  await testInfo.attach("rendered overview", { body: preview, contentType: "image/png" });
  expect(errors).toEqual([]);
});

test("workspace uses a bright green accent with legible actions and mobile touch targets", async ({ page }, testInfo) => {
  await page.goto("/");
  const activeLink = page.getByRole("link", { name: "Overview", exact: true });
  const action = page.getByRole("button", { name: "Investigate with AI" });
  await expect(activeLink).toHaveAttribute("aria-current", "page");
  await expect(page.locator(".brand-mark")).toHaveCSS("background-color", "rgb(3, 199, 90)");
  const contrast = await action.evaluate((element) => {
    const style = getComputedStyle(element);
    const luminance = (rgb: string) => {
      const values = [...rgb.matchAll(/\d+/g)].slice(0, 3).map(([value]) => {
        const channel = Number(value) / 255;
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      });
      return values[0] * 0.2126 + values[1] * 0.7152 + values[2] * 0.0722;
    };
    const tones = [luminance(style.backgroundColor), luminance(style.color)].sort((a, b) => b - a);
    return (tones[0] + 0.05) / (tones[1] + 0.05);
  });
  expect(contrast).toBeGreaterThanOrEqual(4.5);
  if (testInfo.project.name === "mobile") {
    expect((await activeLink.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    expect((await page.getByLabel("Carrier", { exact: true }).boundingBox())?.height).toBeGreaterThanOrEqual(44);
  }
  await activeLink.focus();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Ask analytics" })).toBeFocused();
});

test("assistant streams an answer and the citation opens the authorized evidence table", async ({ page }) => {
  await page.goto("/#ask");
  await page.getByRole("textbox", { name: "Question" }).fill("How many orders were delivered late last month?");
  const response = page.waitForResponse((entry) => entry.url().endsWith("/api/assistant"));
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  const stream = await response;
  expect(stream.headers()["content-type"]).toContain("text/event-stream");
  await expect(page.getByTestId("agent-result")).toContainText("4");
  const frames = await stream.text();
  expect(frames.indexOf("event: phase")).toBeLessThan(frames.indexOf("event: result"));
  expect(frames).toContain('"step":"query_orders"');
  expect(frames).toContain("event: done");
  await page.getByRole("link", { name: "Open underlying data" }).click();
  await expect(page.getByRole("heading", { name: "Analysis evidence" })).toBeVisible();
  await expect(page.getByRole("main")).toContainText("2025-12-01");
  await expect(page.getByRole("table", { name: "Underlying data" })).toContainText("4");
  await page.reload();
  await expect(page.getByRole("table", { name: "Underlying data" })).toContainText("4");
  await page.goto(page.url().replace(/version=[^&]+/, "version=invalid-snapshot"));
  await expect(page.getByRole("main").getByRole("alert")).toContainText("different snapshot");
  await expect(page.getByRole("table", { name: "Underlying data" })).toHaveCount(0);
});
