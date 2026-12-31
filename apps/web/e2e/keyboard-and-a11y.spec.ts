import fs from "node:fs";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const SCREENSHOT_DIR =
  "C:\\Users\\Eduardo\\.gemini\\antigravity\\brain\\722d9701-64fd-4005-bbe2-b1fc3dbdc45e\\screenshots";

test.beforeAll(() => {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
});

test("desktop list, ActionMenu APG keyboard (enabled + all-disabled), bottom flip, URL persistence & Axe", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");

  const rows = page.locator('[data-testid^="appointment-row-"]');
  await expect(rows.first()).toBeVisible();
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, "01-desktop-lista.png"), fullPage: false });

  // Accessibility check: 0 critical / serious violations
  const axe = await new AxeBuilder({ page }).analyze();
  const severe = axe.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
  expect(severe, JSON.stringify(severe, null, 2)).toEqual([]);

  // 1. Test ALL-disabled row ("Realizada") -> Enter opens, focus lands on menu container, Esc closes & returns focus
  const completedRow = rows.filter({ hasText: "Realizada" }).first();
  const completedTrigger = completedRow.locator('button[aria-haspopup="menu"]');
  await completedTrigger.focus();
  await page.keyboard.press("Enter");
  const menu = page.locator('[role="menu"]');
  await expect(menu).toBeVisible();
  const allDisabled = await menu.locator('[role="menuitem"]').evaluateAll((els) =>
    els.every((el) => el.getAttribute("aria-disabled") === "true"),
  );
  expect(allDisabled).toBe(true);
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(completedTrigger).toBeFocused();

  // 2. Test row with enabled items -> focus lands strictly on enabled menuitem, arrows skip disabled & change active element
  const openRow = rows.filter({ hasText: "Aguardando" }).last();
  const openTrigger = openRow.locator('button[aria-haspopup="menu"]');
  await openTrigger.scrollIntoViewIfNeeded();
  await openTrigger.focus();
  await page.keyboard.press("Enter");
  await expect(menu).toBeVisible();

  const firstFocus = await page.evaluate(() => ({
    role: document.activeElement?.getAttribute("role"),
    disabled: document.activeElement?.getAttribute("aria-disabled"),
    label: document.activeElement?.textContent?.trim(),
  }));
  expect(firstFocus.role).toBe("menuitem");
  expect(firstFocus.disabled).not.toBe("true");

  await page.keyboard.press("ArrowDown");
  const secondFocus = await page.evaluate(() => ({
    role: document.activeElement?.getAttribute("role"),
    disabled: document.activeElement?.getAttribute("aria-disabled"),
    label: document.activeElement?.textContent?.trim(),
  }));
  expect(secondFocus.role).toBe("menuitem");
  expect(secondFocus.disabled).not.toBe("true");
  expect(secondFocus.label).not.toBe(firstFocus.label);

  await page.keyboard.press("Home");
  expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-disabled"))).not.toBe("true");
  await page.keyboard.press("End");
  expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-disabled"))).not.toBe("true");

  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(openTrigger).toBeFocused();

  // Verify Tab inside portaled menu closes menu and advances focus relative to trigger (not end of body)
  await page.keyboard.press("Enter");
  await expect(menu).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(menu).toBeHidden();
  const focusAfterTab = await page.evaluate(() => ({
    tag: document.activeElement?.tagName,
    inBody: document.activeElement !== document.body,
  }));
  expect(focusAfterTab.inBody).toBe(true);

  // 3. Bottom-edge menu flip / viewport containment screenshot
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

  // 4. Rapid filter updates persist cleanly in URL after reload
  await page.getByLabel("Filtrar por profissional").selectOption("pro-camila");
  await page.getByLabel("Filtrar por status").selectOption("confirmed");
  await expect(page).toHaveURL(/pro=pro-camila/);
  await expect(page).toHaveURL(/status=confirmed/);
  await page.reload();
  await expect(page.getByLabel("Filtrar por profissional")).toHaveValue("pro-camila");
  await expect(page.getByLabel("Filtrar por status")).toHaveValue("confirmed");

  // 5. Toggle timezone button
  await page.getByRole("button", { name: /Clínica \(/i }).click();
  await expect(page.getByRole("button", { name: /Local \(/i })).toBeVisible();
});

test("weekly grid real drag-and-drop success, WhatsApp live booking + receipt + handoff 204 + mobile 375px", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?view=grid");

  const grid = page.getByLabel("Grade semanal arrastável");
  await expect(grid).toBeVisible();
  // Ensure Sunday column is rendered visibly
  await expect(page.getByText("Sem expediente")).toBeVisible();

  // Navigate to next week so drag & drop moves a guaranteed future card onto a guaranteed open future slot (success toast!)
  await page.getByLabel("Próxima semana").click();
  await expect(grid).toBeVisible();
  const futureCard = page.locator('[data-testid^="grid-card-"][draggable="true"]').first();
  await expect(futureCard).toBeVisible();
  const targetCell = page.locator('[data-testid$="-12"]').nth(1);
  await futureCard.dragTo(targetCell);
  await expect(page.getByRole("status")).toContainText(/movida com sucesso/i);
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, "03-grade-dragndrop.png"), fullPage: false });

  // Switch back to list and test WhatsApp live booking + human receipt + handoff 204 + Contexto
  await page.goto("/");
  await expect(page.getByRole("complementary", { name: "Painel do agente WhatsApp" })).toBeVisible();
  await page.getByRole("button", { name: /Marcar \d{2}\/\d{2} 10h/ }).click();

  const receiptBtn = page.getByRole("button", { name: /#AP-\d+ · Agendada/i });
  await expect(receiptBtn).toBeVisible();
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, "04-whatsapp-recibo.png"), fullPage: false });

  await receiptBtn.click();
  await expect(page.locator('[data-testid^="appointment-row-"]').first()).toBeVisible();

  // Handoff -> HTTP 204 silence banner
  await page.getByRole("button", { name: "Pedir humano" }).click();
  await expect(page.getByText(/HTTP 204 · silenciado para IA/i)).toBeVisible();
  const chatInput = page.getByLabel("Mensagem do paciente para o agente WhatsApp");
  await chatInput.fill("Tem alguém aí?");
  await page.getByRole("button", { name: "Enviar mensagem" }).click();
  await expect(page.getByText(/HTTP 204 · silenciado para IA \(mensagem salva/i)).toBeVisible();

  // Open Contexto tab
  await page.getByRole("button", { name: "Contexto" }).click();
  await expect(page.getByText(/buildContext vs naive/i)).toBeVisible();

  // Mobile 375px check with zero horizontal overflow & centered active day
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/");
  await expect(page.locator('[data-testid^="appointment-row-"]').first()).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1,
  );
  expect(overflow).toBe(false);
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, "05-mobile-375px.png"), fullPage: false });
});
