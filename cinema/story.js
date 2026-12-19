export const chapters=[
 ['/sales',['المبيعات','Sales','فرۆشتن'],['فاتورة بكل التفاصيل','A complete receipt','پسوڵەیەکی ورد'],['من سعة الجهاز إلى رقمه التسلسلي وسعره، كل التفاصيل تبقى في فاتورة واحدة.','Capacity, serial number and price stay together on one receipt.','قەبارەی بیرگە و ژمارەی زنجیرەیی و نرخ لە یەک پسوڵەدا.']],
 ['/inventory',['المخزون','Inventory','کۆگا'],['كل جهاز بمكانه','Every phone in place','هەر ئامێرێک لە جێی خۆی'],['حتى لو تشابه الموديل واللون، تعرف كل جهاز من رقم IMEI الخاص به.','Tell identical phones apart by their unique IMEI.','تەنانەت ئەگەر مۆدێل و ڕەنگ هاوشێوە بن، بە IMEI هەر ئامێرێک بناسەوە.']],
 ['/reports',['الحسابات','Accounts','ژمێریاری'],['شكد ربحت من البيعة؟','What did you earn?','چەند قازانجت کرد؟'],['بعت الجهاز بـ 1,200,000 د.ع وتكلفته 950,000 د.ع. الفرق هو ربحك الإجمالي قبل المصاريف.','A 1,200,000 IQD sale less 950,000 IQD in cost gives your gross profit before expenses.','نرخی فرۆشتن 1,200,000 دینارە و تێچوو 950,000 دینار. جیاوازییەکە قازانجی گشتییە پێش خەرجی.']],
 ['/maintenance',['الصيانة','Repairs','چاککردنەوە'],['من الاستلام إلى التسليم','From intake to handover','لە وەرگرتنەوە بۆ ڕادەستکردن'],['تابع العطل والقطع المستبدلة وأجور العمل في تذكرة صيانة واحدة.','Keep the fault, replacement parts and labour on one repair ticket.','کێشەکە و پارچە گۆڕاوەکان و کرێی کار لە یەک وەسڵدا ببینە.']],
 ['/warranties',['الضمان','Warranty','گەرەنتی'],['ضمان مرتبط بالجهاز','Warranty by device','گەرەنتی بۆ هەر ئامێرێک'],['ابحث بالرقم التسلسلي حتى تتأكد من مدة الضمان وتاريخ انتهائه.','Look up the serial number to check the warranty period and expiry date.','بە ژمارەی زنجیرەیی ماوەی گەرەنتی و بەرواری بەسەرچوون ببینە.']],
 ['/installments',['الأقساط','Installments','قیستەکان'],['كل دفعة بموعدها','Every payment in sight','هەر قیستێک لە کاتی خۆیدا'],['من أصل 12 قسط، اندفعت 3 أقساط وباقي 900,000 د.ع موزّعة على 9 أشهر.','Three of twelve payments received. The remaining 900,000 IQD is spread over nine months.','لە 12 قیست، 3 قیست دراوە. 900,000 دینار بۆ 9 مانگ ماوە.']]
];
export const clamp=n=>Math.min(1,Math.max(0,n));
export const ease=(a,b,n)=>{const t=clamp((n-a)/(b-a));return t*t*(3-2*t)};
export const times=[0,.84,2.21,3.09,4.09,5.09,6.09,7.09,8.09,9.35];
export const end=9.45;
