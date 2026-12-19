ALTER TABLE `sale_items` ADD `returned_quantity` int NOT NULL DEFAULT 0;

UPDATE `sale_items` AS si
LEFT JOIN (
  SELECT `saleItemId`, SUM(`quantity`) AS `total_returned`
  FROM `returns`
  WHERE `status` = 'completed'
  GROUP BY `saleItemId`
) AS completed_returns ON completed_returns.`saleItemId` = si.`id`
SET si.`returned_quantity` = LEAST(si.`quantity`, COALESCE(completed_returns.`total_returned`, 0));
