// Follow the same disclosure and buttons a user takes to reach each view.
export async function openAction(page, key) {
  if (key === "Proofs" || key === "Simulator") {
    const trigger = page.locator(".proofs-trigger");
    if (await trigger.getAttribute("aria-expanded") === "false") await trigger.click();
  }
  await page.locator('[data-do="' + key + '"]').click();
}
