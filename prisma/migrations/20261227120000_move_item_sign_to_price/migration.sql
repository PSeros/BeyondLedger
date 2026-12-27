-- Move the sign from quantity to unitPrice; totalPrice stays the same.
UPDATE "Item" SET "quantity" = -"quantity", "unitPrice" = -"unitPrice" WHERE "quantity" < 0;
