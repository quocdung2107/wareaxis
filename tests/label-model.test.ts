import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  block, fitSize, moveBlock, normalizeNamedList, normalizeTemplate, paginate, perPageFactor, removeNamed, renameNamed,
  saveNamed, scaleBlocks, stepSize, toggleAuto, type LabelTemplate,
  a4Paper, cellRects, contentSize, normalizePaper, paperError, paperFactor, TOMY_109,
} from '../src/features/label-maker/model.ts'
import {
  emptyDraft, flagsText, fmtDay, fmtWeight, migrateOldAddressPrefs, normalizeDraft, packageCount, recipientFromCustomer,
  SHIP_DEFAULT, shipBlocker, shipValues,
} from '../src/features/label-maker/shipping.ts'
import { locDefault, migrateOldLocPrefs, oldCodeSource } from '../src/features/label-maker/locationSku.ts'
import { normalizeCustomer } from '../src/shared/inventory/customers.ts'
import { CUST_DEFAULT, custItems, normalizePicks } from '../src/features/label-maker/customerLabel.ts'
import { guessListMapping, rowsToItems, uniqueLocations } from '../src/features/label-maker/excelList.ts'

const DEF: LabelTemplate = {
  v: 1, font: 'sans', perPage: 1, codeType: 'code128', paper: null, offsetX: 0, offsetY: 0,
  blocks: [block('a', 20), block('b', 30, { bold: true }), block('c', 'auto', { maxSize: 40 })],
}

test('normalizeTemplate: rác / rỗng → mặc định', () => {
  assert.deepEqual(normalizeTemplate(null, DEF), DEF)
  assert.deepEqual(normalizeTemplate('x', DEF), DEF)
  assert.deepEqual(normalizeTemplate({ blocks: [] }, DEF).blocks.map((b) => b.field), ['a', 'b', 'c'])
})

test('normalizeTemplate: giữ thứ tự đã lưu, bỏ trường lạ/trùng, thêm trường mới ẩn', () => {
  const t = normalizeTemplate({ font: 'mono', perPage: 4, blocks: [{ field: 'c', size: 12 }, { field: 'zzz' }, { field: 'a', bold: true }, { field: 'c' }] }, DEF)
  assert.deepEqual(t.blocks.map((b) => b.field), ['c', 'a', 'b'])
  assert.equal(t.font, 'mono')
  assert.equal(t.perPage, 4)
  assert.equal(t.blocks[0].size, 12)
  assert.equal(t.blocks[1].bold, true)
  assert.equal(t.blocks[2].show, false, 'trường mới thêm vào mẫu cũ thì ẩn')
})

test('normalizeTemplate: giá trị sai kiểu dùng mặc định; giữ box (phương án C)', () => {
  const t = normalizeTemplate({ font: 'comic', perPage: 3, blocks: [{ field: 'a', size: 'big', align: 'x', box: { x: 1, y: 2, w: 3, h: 4 } }] }, DEF)
  assert.equal(t.font, 'sans')
  assert.equal(t.perPage, 1)
  assert.equal(t.blocks[0].size, 20)
  assert.equal(t.blocks[0].align, 'left')
  assert.deepEqual(t.blocks[0].box, { x: 1, y: 2, w: 3, h: 4 })
})

test('moveBlock: lên/xuống, không vượt biên', () => {
  const b = DEF.blocks
  assert.deepEqual(moveBlock(b, 0, 1).map((x) => x.field), ['b', 'a', 'c'])
  assert.deepEqual(moveBlock(b, 2, -1).map((x) => x.field), ['a', 'c', 'b'])
  assert.equal(moveBlock(b, 0, -1), b)
  assert.equal(moveBlock(b, 2, 1), b)
})

test('stepSize / toggleAuto: giới hạn và chuyển chế độ tự co', () => {
  assert.equal(stepSize(block('a', 6), -1).size, 6)
  assert.equal(stepSize(block('a', 200), 5).size, 200)
  assert.equal(stepSize(block('a', 20), 1).size, 21)
  const auto = toggleAuto(block('a', 33))
  assert.equal(auto.size, 'auto')
  assert.equal(auto.maxSize, 33)
  assert.equal(toggleAuto(auto).size, 33)
  assert.equal(stepSize(auto, -3).size, 30, 'đang tự co thì bấm −/+ chuyển về cỡ cố định từ maxSize')
  assert.equal(stepSize(block('q', 200), 0, 'code').size, 120, 'mã: giới hạn mm')
})

test('scaleBlocks / perPageFactor: đổi số nhãn/trang co cỡ theo ô', () => {
  assert.equal(perPageFactor(1, 1), 1)
  const f = perPageFactor(1, 4)
  assert.ok(f > 0.4 && f < 0.6)
  const s = scaleBlocks(DEF.blocks, 0.5)
  assert.equal(s[0].size, 10)
  assert.equal(s[2].size, 'auto')
  assert.equal(s[2].maxSize, 20)
})

test('fitSize: tìm cỡ lớn nhất vừa khung', () => {
  assert.equal(fitSize(() => true, 40), 40)
  assert.equal(fitSize((s) => s <= 17.3, 40), 17)
  assert.equal(fitSize(() => false, 40, 6), 6)
})

test('mẫu có tên: lưu, ghi đè không phân biệt hoa thường, đổi tên, xoá, đọc rác', () => {
  let l = saveNamed([], ' Giao 4 ', DEF)
  l = saveNamed(l, 'giao 4', { ...DEF, font: 'mono' })
  assert.equal(l.length, 1)
  assert.equal(l[0].t.font, 'mono')
  l = saveNamed(l, 'A', DEF)
  assert.deepEqual(l.map((x) => x.name), ['A', 'giao 4'])
  assert.equal(renameNamed(l, 'A', 'GIAO 4'), l, 'không đổi sang tên trùng')
  assert.deepEqual(renameNamed(l, 'A', 'B').map((x) => x.name), ['B', 'giao 4'])
  assert.deepEqual(removeNamed(l, 'A').map((x) => x.name), ['giao 4'])
  assert.deepEqual(normalizeNamedList([{ name: 'x', t: null }, 5, { t: {} }], DEF).map((x) => x.name), ['x'])
})

test('paginate: chia trang, bỏ qua ô đầu tờ 1', () => {
  assert.deepEqual(paginate([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]])
  assert.deepEqual(paginate([], 4), [])
  assert.deepEqual(paginate([1, 2, 3], 4, 2), [[null, null, 1, 2], [3]])
  assert.deepEqual(paginate([1], 4, 99), [[null, null, null, 1]], 'skip tối đa per-1')
})

test('Tomy 109: 55 ô nằm trong tờ A5, ô cuối đúng vị trí', () => {
  assert.equal(paperError(TOMY_109), '')
  const r = cellRects(TOMY_109)
  assert.equal(r.length, 55)
  const last = r[54]
  assert.ok(last.x + last.w <= 148 && last.y + last.h <= 210)
  assert.deepEqual(contentSize(TOMY_109), [37, 12])
  const moved = cellRects(TOMY_109, 1.5, -1)
  assert.equal(moved[0].x, TOMY_109.marginLeft + 1.5)
  assert.equal(moved[0].y, TOMY_109.marginTop - 1)
})

test('paperError / normalizePaper / a4Paper', () => {
  assert.match(paperError({ ...TOMY_109, cols: 13 }), /tràn ngang/)
  assert.match(paperError({ ...TOMY_109, rows: 6 }), /tràn dọc/)
  assert.match(paperError({ ...TOMY_109, gapX: -1 }), /âm/)
  assert.equal(normalizePaper({ ...TOMY_109, rows: 6 }), null)
  assert.deepEqual(normalizePaper(TOMY_109), TOMY_109)
  assert.equal(normalizePaper({ w: 1 }), null)
  assert.equal(paperError(a4Paper(8)), '')
  assert.equal(cellRects(a4Paper(4)).length, 4)
  const t = normalizeTemplate({ paper: TOMY_109, offsetX: 99 }, DEF)
  assert.deepEqual(t.paper, TOMY_109)
  assert.equal(t.offsetX, 20)
  assert.equal(normalizeTemplate({ paper: { w: 'x' } }, DEF).paper, null)
  assert.ok(paperFactor(a4Paper(1), TOMY_109) < 0.1)
})

// ---------- Nhãn giao hàng ----------
test('packageCount / fmtDay / fmtWeight / flagsText', () => {
  assert.equal(packageCount(''), 1)
  assert.equal(packageCount('0'), 1)
  assert.equal(packageCount('3'), 3)
  assert.equal(packageCount('2.7'), 2)
  assert.equal(packageCount('9999'), 500)
  assert.equal(fmtDay('2026-12-06'), '06/12/2026')
  assert.equal(fmtDay(''), '')
  assert.equal(fmtWeight('25,5'), '25,5 kg')
  assert.equal(fmtWeight('2 bao'), '2 bao')
  assert.equal(flagsText({ fragile: true, upright: false, dry: true }), 'DỄ VỠ · TRÁNH ẨM')
})

test('shipValues: kiện i/N, trường tự đặt, người gửi', () => {
  const d = emptyDraft()
  d.rcp = { name: ' Cty A ', address: 'Q1', contact: '', phone: '090' }
  d.orderCode = 'DH-0001'
  d.custom[0] = { label: 'Số PO', value: 'PO9' }
  d.custom[1] = { label: '', value: 'chỉ giá trị' }
  d.custom[2] = { label: 'Bỏ', value: ' ' }
  const v = shipValues(d, { name: 'Kho B', address: '', phone: '' }, 2, 3)
  assert.equal(v['rcp.name'], 'Cty A')
  assert.equal(v.package, 'Kiện 2/3')
  assert.equal(v['order.barcode'], 'DH-0001')
  assert.equal(v['sender.name'], 'Kho B')
  assert.equal(v.custom1, 'Số PO: PO9')
  assert.equal(v.custom2, 'chỉ giá trị')
  assert.equal(v.custom3, '')
})

test('shipBlocker: cần tên và địa chỉ người nhận', () => {
  const d = emptyDraft()
  assert.match(shipBlocker(d), /tên/)
  d.rcp.name = 'A'
  assert.match(shipBlocker(d), /địa chỉ/)
  d.rcp.address = 'B'
  assert.equal(shipBlocker(d), '')
})

test('recipientFromCustomer: địa chỉ giao ưu tiên, gộp 2 SĐT', () => {
  const r = recipientFromCustomer(normalizeCustomer({ code: 'K', name: 'A', address: 'ĐC chung', delivery_address: '', phone1: '1', phone2: '2' }))
  assert.equal(r.address, 'ĐC chung')
  assert.equal(r.phone, '1 / 2')
})

test('normalizeDraft: dữ liệu thiếu/hỏng', () => {
  const d = normalizeDraft({ rcp: { name: 'X' }, flags: { fragile: true }, custom: [{ label: 'L' }], packages: '' })
  assert.equal(d.rcp.name, 'X')
  assert.equal(d.rcp.address, '')
  assert.equal(d.flags.fragile, true)
  assert.equal(d.custom.length, 3)
  assert.equal(d.custom[0].label, 'L')
  assert.equal(d.packages, '1')
  assert.deepEqual(normalizeDraft(null), emptyDraft())
})

test('migrateOldAddressPrefs: giữ cỡ/đậm 5 dòng cũ, mẫu hợp lệ', () => {
  assert.equal(migrateOldAddressPrefs(null), null)
  const t = migrateOldAddressPrefs({ nameSize: 60, nameBold: false, phoneSize: 14 })!
  const by = (f: string) => t.blocks.find((b) => b.field === f)!
  assert.equal(by('rcp.name').size, 60)
  assert.equal(by('rcp.name').bold, false)
  assert.equal(by('rcp.phone').size, 14)
  assert.deepEqual(normalizeTemplate(t, SHIP_DEFAULT), t)
})

// ---------- Nhãn vị trí / SKU ----------
test('locDefault: cỡ giữ như bản cũ theo số nhãn/trang', () => {
  const t = locDefault(8)
  assert.equal(t.blocks[0].maxSize, 30)
  assert.equal(t.blocks[0].size, 'auto')
  assert.equal(t.blocks.find((b) => b.field === 'description')!.size, 11)
})

test('migrateOldLocPrefs / oldCodeSource', () => {
  const t = migrateOldLocPrefs({ perPage: 2, show: { batch: false, expiry: true }, code: 'sku', codeType: 'qr' })!
  const by = (f: string) => t.blocks.find((b) => b.field === f)!
  assert.equal(t.perPage, 2)
  assert.equal(t.codeType, 'qr')
  assert.equal(by('batch').show, false)
  assert.equal(by('expiry').show, true)
  assert.equal(by('code').show, true)
  assert.equal(by('code').size, 30)
  assert.equal(oldCodeSource({ code: 'none' }), 'location')
  assert.equal(oldCodeSource({ code: 'batch' }), 'batch')
  assert.equal(migrateOldLocPrefs({ code: 'none' })!.blocks.find((b) => b.field === 'code')!.show, false)
})

// ---------- Danh sách từ file Excel ----------
test('guessListMapping: tiêu đề tiếng Việt có dấu / tiếng Anh', () => {
  assert.deepEqual(guessListMapping(['Vị trí', 'SKU', 'Lô', 'Tên hàng', 'HSD']), { location: 0, sku: 1, batch: 2, description: 3, expiry: 4 })
  assert.deepEqual(guessListMapping(['Location', 'Item Code', 'Qty']), { location: 0, sku: 1 })
})

test('rowsToItems: bỏ dòng không vị trí/SKU, đổi ngày, uniqueLocations', () => {
  const r = rowsToItems([['A-1', 'S1', 45000], ['', '', 1], ['A-1', 'S2', '01/02/2027'], ['B-2', '', null]], { location: 0, sku: 1, expiry: 2 })
  assert.equal(r.items.length, 3)
  assert.equal(r.skipped, 1)
  assert.equal(r.items[0].expiry, '2023-03-15')
  assert.equal(r.items[1].expiry, '2027-02-01')
  assert.deepEqual(uniqueLocations(r.items).map((i) => i.location), ['A-1', 'B-2'])
})

// ---------- Tem khách hàng ----------
test('custItems: lặp theo số lượng, bỏ khách đã xoá, giới hạn', () => {
  const cs = [normalizeCustomer({ code: 'KH1', name: 'Cty A', short_name: 'A' }), normalizeCustomer({ code: 'KH2', name: 'Cty B' })]
  const items = custItems([{ code: 'kh1', qty: 2 }, { code: 'XX', qty: 5 }, { code: 'KH2', qty: 1.9 }], cs)
  assert.deepEqual(items.map((i) => i.values.code), ['KH1', 'KH1', 'KH2'])
  assert.equal(items[0].values.name, 'Cty A')
  assert.equal(new Set(items.map((i) => i.key)).size, 3)
  assert.equal(custItems([{ code: 'KH1', qty: 99999 }], cs).length, 2000)
  assert.deepEqual(normalizePicks([{ code: 'A' }, { qty: 1 }, null]), [{ code: 'A', qty: 1 }])
  assert.equal(normalizeTemplate(CUST_DEFAULT, CUST_DEFAULT).paper?.cols, 11)
})
