# نظام المخزون والصيانة - المنطق الذكي

## المشاكل الحالية:
1. القطع المرسلة للصيانة تظهر في المخزون أيضاً
2. عدم وجود تتبع واضح لحالة القطعة
3. عدم وجود انتقال سلس بين المخزون والصيانة

## الحل - المنطق الذكي:

### 1. عند إضافة مشتراة (Create Purchase):
```
IF destination = "maintenance":
  - Create record in maintenance table
  - DO NOT create record in inventory table
  - Set supplierPurchases.status = "pending_maintenance"
  
ELSE IF destination = "inventory":
  - Create record in inventory table
  - DO NOT create record in maintenance table
  - Set supplierPurchases.status = "in_inventory"
```

### 2. عند عرض المخزون (Get Inventory):
```
SELECT * FROM inventory 
WHERE status = "available" OR status = "reserved"
AND purchaseId NOT IN (SELECT purchaseId FROM maintenance WHERE status != "completed")
```

### 3. عند عرض الصيانة (Get Maintenance):
```
SELECT * FROM maintenance 
WHERE status IN ("pending", "in_progress")
AND purchaseId IN (SELECT id FROM supplierPurchases WHERE status = "in_maintenance")
```

### 4. عند إكمال الصيانة (Complete Maintenance):
```
UPDATE maintenance SET status = "completed" WHERE id = ?
UPDATE supplierPurchases SET status = "ready_for_stock" WHERE id = ?
- Now item can be moved to inventory
```

### 5. عند نقل من الصيانة للمخزون (Move to Inventory):
```
IF maintenance.status = "completed":
  - Create new record in inventory table
  - Update supplierPurchases.status = "in_inventory"
  - Update inventory.purchasePriceDinar += maintenance.costDinar
```

## الحقول المهمة:

### supplierPurchases:
- `status`: pending_maintenance, in_maintenance, ready_for_stock, in_inventory, sold

### inventory:
- `status`: available, reserved, sold
- `itemStatus`: new, needs_maintenance, in_maintenance, ready
- `purchaseId`: link to supplierPurchases

### maintenance:
- `status`: pending, in_progress, completed
- `purchaseId`: link to supplierPurchases
- `costDinar`: تكلفة الصيانة
