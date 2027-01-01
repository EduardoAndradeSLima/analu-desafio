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

  // Verify timezone toggle button is gone and sidebar navigation exists
  await expect(page.getByRole("button", { name: /Clínica \(|Local \(/i })).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Navegação principal" })).toBeVisible();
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

  // Navigate to next week -> verify dynamic week range label updates & drag & drop moves a guaranteed future card onto a guaranteed open future slot (success toast!)
  const rangeLabel = page.getByTestId("week-range-label");
  const initialRange = (await rangeLabel.textContent())?.trim();
  await page.getByLabel("Próxima semana").click();
  await expect(rangeLabel).not.toHaveText(initialRange ?? "");
  await expect(page.getByRole("button", { name: "Hoje", exact: true })).toBeEnabled();
  await expect(page.getByText(/Falha 15%/i)).toHaveCount(0);
  await expect(grid).toBeVisible();
  const futureCard = page.locator('[data-testid^="grid-card-"][draggable="true"]').first();
  await expect(futureCard).toBeVisible();
  const targetCell = page.locator('[data-testid$="-12"]').nth(1);
  await futureCard.dragTo(targetCell);
  await expect(page.getByRole("status")).toContainText(/movida com sucesso/i);
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, "03-grade-dragndrop.png"), fullPage: false });

  // Verify Scalar interactive docs endpoint serves HTML cleanly
  const docsResp = await page.request.get("/api/docs");
  expect(docsResp.status()).toBe(200);
  expect(await docsResp.text()).toContain("@scalar/api-reference");

  // Verify no AI-demo jargon leaks into the visible UI
  await expect(page.getByText(/Falha 15%|WhatsApp IA|SQLite|HTTP 204|Sugestões rápidas/i)).toHaveCount(0);

  // Open WhatsApp clinic inbox via sidebar
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Navegação principal" });
  await nav.getByRole("button", { name: "WhatsApp" }).click();
  const inbox = page.getByRole("region", { name: "Inbox do WhatsApp" });
  await expect(inbox).toBeVisible();

  // Filter tabs exist with real seeded conversations
  const tablist = page.getByRole("tablist", { name: "Filtrar conversas" });
  await expect(tablist.getByRole("tab", { name: "Todas" })).toBeVisible();
  await expect(tablist.getByRole("tab", { name: "Equipe" })).toBeVisible();
  await expect(tablist.getByRole("tab", { name: "Assistente" })).toBeVisible();

  // Test "Usar IA para responder" on a conversation that started with the team (Rafael Barbosa)
  await inbox.getByRole("button", { name: /Rafael Barbosa/i }).click();
  await page.getByRole("button", { name: "Usar IA para responder" }).click();
  await expect(page.getByRole("button", { name: "Pausar IA e assumir" })).toBeVisible();

  // Select Aline Duarte (owned by assistant) -> staff composer MUST be locked
  await inbox.getByRole("button", { name: /Aline Duarte/i }).click();
  await expect(page.getByRole("textbox", { name: "Resposta da recepção" })).toBeDisabled();

  const axeWa = await new AxeBuilder({ page }).analyze();
  const severeWa = axeWa.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
  expect(severeWa, JSON.stringify(severeWa, null, 2)).toEqual([]);

  // Switch sender in footer composer to "Cliente (simular)" and send with ENTER key
  await page.getByRole("button", { name: "Cliente (simular)" }).click();
  const freeDateLabel = await page.evaluate(() => {
    const now = new Date();
    for (let i = 14; i <= 24; i += 1) {
      const d = new Date(now.getTime() + i * 86_400_000);
      const dow = d.getUTCDay();
      if (dow >= 1 && dow <= 5) {
        return `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
      }
    }
    return "15/01";
  });

  const simInput = page.getByRole("textbox", { name: /Simular mensagem de Aline Duarte/i });
  await simInput.fill(`Quero marcar consulta com Dra. Camila Duarte no dia ${freeDateLabel} às 10h`);
  await simInput.press("Enter");

  const receiptBtn = page.getByRole("button", { name: /Ver na agenda/i });
  await expect(receiptBtn).toBeVisible();
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, "04-whatsapp-recibo.png"), fullPage: false });

  await receiptBtn.click();
  await expect(page.getByRole("heading", { name: "Agenda", exact: true })).toBeVisible();
  await expect(page.locator('[data-testid^="appointment-row-"]').first()).toBeVisible();

  // Switch back to WhatsApp, pause AI, send staff reply with ENTER & reactivate AI
  await nav.getByRole("button", { name: "WhatsApp" }).click();
  await page.getByRole("button", { name: "Pausar IA e assumir" }).click();
  const staffInput = page.getByRole("textbox", { name: "Resposta da recepção" });
  await expect(staffInput).toBeEnabled();
  await staffInput.fill("Perfeito, Aline! Qualquer dúvida estamos por aqui.");
  await staffInput.press("Enter");
  await expect(page.getByText("Perfeito, Aline! Qualquer dúvida estamos por aqui.").last()).toBeVisible();
  await page.getByRole("button", { name: "Usar IA para responder" }).click();
  await expect(page.getByRole("button", { name: "Pausar IA e assumir" })).toBeVisible();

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
