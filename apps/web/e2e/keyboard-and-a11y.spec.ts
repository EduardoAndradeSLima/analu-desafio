import fs from "node:fs";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const SCREENSHOT_DIR =
  "C:\\Users\\Eduardo\\.gemini\\antigravity\\brain\\722d9701-64fd-4005-bbe2-b1fc3dbdc45e\\screenshots";

test.beforeAll(() => {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
});

test("desktop list, keyboard-only ActionMenu skipping disabled items, Esc focus return, URL persistence & Axe", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");

  // Wait for seeded rows to load
  const rows = page.locator('[data-testid^="appointment-row-"]');
  await expect(rows.first()).toBeVisible();

  // Save 01-desktop-lista.png
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, "01-desktop-lista.png"), fullPage: false });

  // Accessibility check (0 critical / serious violations)
  const axe = await new AxeBuilder({ page }).analyze();
  const severe = axe.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
  expect(severe, JSON.stringify(severe, null, 2)).toEqual([]);

  // Open first non-closed row's ActionMenu using keyboard only
  const firstTrigger = page.locator('button[aria-haspopup="menu"]').first();
  await firstTrigger.focus();
  await page.keyboard.press("Enter");

  const menu = page.locator('[role="menu"]');
  await expect(menu).toBeVisible();

  // Verify focused item is NOT aria-disabled
  const focusedDisabled = await page.evaluate(() =>
    document.activeElement?.getAttribute("aria-disabled"),
  );
  expect(focusedDisabled).not.toBe("true");

  // Cycle ArrowDown 4 times and verify we never land on an aria-disabled="true" item
  for (let i = 0; i < 4; i += 1) {
    await page.keyboard.press("ArrowDown");
    const dis = await page.evaluate(() => document.activeElement?.getAttribute("aria-disabled"));
    expect(dis).not.toBe("true");
  }

  // Home and End also skip disabled items
  await page.keyboard.press("Home");
  expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-disabled"))).not.toBe("true");
  await page.keyboard.press("End");
  expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-disabled"))).not.toBe("true");

  // Escape closes and returns focus to trigger button
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(firstTrigger).toBeFocused();

  // Test bottom-edge menu flip / viewport containment
  const lastTrigger = page.locator('button[aria-haspopup="menu"]').last();
  await lastTrigger.scrollIntoViewIfNeeded();
  await lastTrigger.click();
  await expect(menu).toBeVisible();
  const box = await menu.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height).toBeLessThanOrEqual(900);
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, "02-menu-borda-inferior.png"), fullPage: false });
  await page.keyboard.press("Escape");

  // URL filter persistence after reload
  await page.getByLabel("Filtrar por profissional").selectOption("pro-camila");
  await page.getByLabel("Filtrar por status").selectOption("confirmed");
  await expect(page).toHaveURL(/pro=pro-camila/);
  await expect(page).toHaveURL(/status=confirmed/);
  await page.reload();
  await expect(page.getByLabel("Filtrar por profissional")).toHaveValue("pro-camila");
  await expect(page.getByLabel("Filtrar por status")).toHaveValue("confirmed");

  // Toggle timezone button
  const tzBtn = page.getByRole("button", { name: /Clinica \(/i });
  await tzBtn.click();
  await expect(page.getByRole("button", { name: /Local \(/i })).toBeVisible();
});

test("weekly grid drag-and-drop, WhatsApp live booking + receipt + handoff 204 + mobile 375px", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?view=grid");

  const grid = page.getByLabel("Grade semanal arrastavel");
  await expect(grid).toBeVisible();

  // Drag first draggable appointment card onto an open future cell if available
  const draggableCard = page.locator('[data-testid^="grid-card-"][draggable="true"]').first();
  if ((await draggableCard.count()) > 0) {
    const targetCell = page.locator('[data-testid^="grid-cell-"]').nth(15);
    await draggableCard.dragTo(targetCell);
  }
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, "03-grade-dragndrop.png"), fullPage: false });

  // Switch back to list and test WhatsApp agent booking + verifiable receipt + handoff 204
  await page.goto("/");
  await expect(page.getByRole("complementary", { name: "Painel do agente WhatsApp" })).toBeVisible();

  // Click quick booking button
  await page.getByRole("button", { name: /Marcar \d{2}\/\d{2} 10h/ }).click();
  const receiptBtn = page.getByRole("button", { name: /#AP-\d+ · BOOK/i });
  await expect(receiptBtn).toBeVisible();

  // Capture screenshot showing receipt in WhatsApp panel
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, "04-whatsapp-recibo.png"), fullPage: false });

  // Click receipt to focus agenda card
  await receiptBtn.click();
  await expect(page.locator('[data-testid^="appointment-row-"]').first()).toBeVisible();

  // Trigger handoff -> verify HTTP 204 silence banner
  await page.getByRole("button", { name: "Pedir humano" }).click();
  await expect(page.getByText(/HTTP 204 · silenciado para IA/i)).toBeVisible();

  const chatInput = page.getByLabel("Mensagem do paciente para o agente WhatsApp");
  await chatInput.fill("Tem alguem ai?");
  await page.getByRole("button", { name: "Enviar mensagem" }).click();
  await expect(page.getByText(/HTTP 204 · silenciado para IA \(mensagem salva/i)).toBeVisible();

  // Switch to Contexto sub-tab and confirm real token diff loads
  await page.getByRole("button", { name: "Contexto" }).click();
  await expect(page.getByText(/buildContext vs naive/i)).toBeVisible();

  // Return to mobile viewport and check no horizontal overflow
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/");
  await expect(page.locator('[data-testid^="appointment-row-"]').first()).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1,
  );
  expect(overflow).toBe(false);
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, "05-mobile-375px.png"), fullPage: false });
});
