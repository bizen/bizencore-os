export async function enterTaskEditing(page) {
  await page.locator('summary[aria-label="リストのメニュー"]').click();
  await page.getByRole('button', { name: '階層・ボード編集', exact: true }).click();
  await page.getByRole('button', { name: '編集を終了', exact: true }).waitFor();
}
