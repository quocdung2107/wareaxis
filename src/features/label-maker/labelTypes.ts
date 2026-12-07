import type { ComponentType } from 'react'
import LocationSkuTab from './tabs/LocationSkuTab.tsx'
import ShippingTab from './tabs/ShippingTab.tsx'
import CustomerTab from './tabs/CustomerTab.tsx'
import { SHIP_TAB_ID } from './shipping.ts'

export type LabelType = { id: string; label: string; component: ComponentType }

// Thêm loại label mới: thêm 1 phần tử vào đây + 1 file trong tabs/ (dùng chung model.ts, LabelBlocks, BlockEditor).
// Giữ id cũ 'address' cho nhãn giao hàng để tab đang chọn của người dùng không bị đổi.
export const LABEL_TYPES: LabelType[] = [
  { id: 'location-sku', label: 'Nhãn vị trí / SKU', component: LocationSkuTab },
  { id: SHIP_TAB_ID, label: 'Nhãn giao hàng', component: ShippingTab },
  { id: 'customer', label: 'Tem khách hàng', component: CustomerTab },
]
