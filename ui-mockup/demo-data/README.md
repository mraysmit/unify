# Daily holdings · Modules 1 and 2

Use [holdings.csv](holdings.csv) directly or choose **Get lesson files** in Run demo to save a fresh copy. Keep the filename and contents unchanged. If your browser numbers duplicate downloads, rename the copy to `holdings.csv` in another folder. All accounts, identifiers and amounts are fictional.

Open the file in a text editor. In UTF-8, record 1 contains the five headings. Records 2–13 contain 12 holdings, one per line. Set the delimiter to comma and the quote character to double quote. Leave whitespace intact. The second account has a space at each end and the currency is lowercase. Keep them for the later cleanup exercise.

| CSV | JSON | Type | Meaning |
| --- | --- | --- | --- |
| Account | portfolio | STRING | Account label |
| ISIN | isin | STRING | Synthetic security identifier |
| Quantity | units | INT32 | Number of units |
| Price | price | DOUBLE | Local price per unit |
| Currency | currency | STRING | Local currency |

## Check your result

The first data record is `"Growth, Europe",GB0001000002,100,12.50,GBP`. The quotes keep the comma inside one account. Expect five fields, 12 valid records and zero rejected records. Open the downloaded `preview-holdings.json` in a text editor and compare the first of 12 objects.

```json
{"portfolio":"Growth, Europe","isin":"GB0001000002","units":100,"price":12.5,"currency":"GBP"}
```

Quantity and price are numbers. Independently, 100 × 12.50 gives GBP 1,250 and 25 × 41.20 gives USD 1,030 for the next row. This lesson passes through the five fields without adding totals or converting currencies. The last object has 70 units at CAD 24.25.

For a second check, use **Check downloaded JSON** at step 2.13 to select your downloaded file. The lesson compares all five values and their types in each row with the prepared JSON. A mismatch leaves you at the same step to try again. Only the comparison result appears in the guide.

**Position files** describes the logical folder `/demo-data`. Only choosing the file loads your local copy. Watch and **Use sample instead** read the bundled equivalent. Saving **Daily holdings** stores a design in the temporary training workspace. It neither publishes data nor writes to the configured destination. Exit discards training resources. A file downloaded explicitly stays on your computer.
