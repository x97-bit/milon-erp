# Bug Investigation: Internal Maintenance Not Showing Items

## Current State
- In Purchases page: 1 item shows "في الصيانة" (in maintenance) status
- Item: 12 pro max, green, IMEI: 5453553554, $315
- In Maintenance page: Shows 0 items

## Issue
The Maintenance page is not displaying items that have status "in_maintenance" from inventory.

## Next Steps
1. Check Maintenance page code to see how it queries items
2. Check if it's looking at inventory items with status "in_maintenance"
3. Fix the query to show the correct items
