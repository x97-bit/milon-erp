/*
 * Milon GitHub Pages demo.
 * The page intentionally uses only in-memory sample data and does not make
 * fetch/XHR/WebSocket calls. Nothing is persisted or sent to production.
 */

const money = new Intl.NumberFormat("ar-IQ");

const state = {
  sales: [
    { customer: "أحمد كريم", product: "iPhone 16 Pro", type: "نقدي", amount: 1650000, time: "10:45 ص" },
    { customer: "سارة علي", product: "Samsung S25 Ultra", type: "إلكتروني", amount: 1425000, time: "09:28 ص" },
    { customer: "محمد حاتم", product: "AirPods Pro", type: "أجل", amount: 285000, time: "09:04 ص" }
  ],
  revenue: 3360000,
  profit: 968000,
  sold: 8
};

const copy = {
  dashboard: { label: "لوحة التحكم", eyebrow: "ملخص اليوم", title: "أهلاً بك في Milon", description: "راقب الأداء التشغيلي والمالي لمتجرك من مكان واحد." },
  newSale: { label: "بيع جديد", eyebrow: "عملية تجريبية", title: "سجّل عملية بيع", description: "جرّب نموذج البيع ثم شاهد كيف تتغير مؤشرات الديمو فوراً." },
  sales: { label: "المبيعات", eyebrow: "سجل المبيعات", title: "مبيعات اليوم", description: "قائمة مبيعات افتراضية توضح قراءة الفواتير وطريقة الدفع." },
  inventory: { label: "المخزون", eyebrow: "إدارة المخزون", title: "الأصناف المتوفرة", description: "راقب الكميات وقيمة المخزون في واجهة مبسطة." },
  reports: { label: "التقارير", eyebrow: "المؤشرات المالية", title: "نظرة مالية", description: "مثال على عرض الأرباح والمصروفات والمؤشرات التشغيلية." },
  debts: { label: "حسابات العملاء", eyebrow: "الذمم المدينة", title: "متابعة الديون", description: "نموذج مبسط لسجل الذمم والدفعات دون أي بيانات حقيقية." }
};

const content = document.querySelector("#demo-content");
const viewLabel = document.querySelector("#view-label");
const title = document.querySelector("#page-title");
const eyebrow = document.querySelector("#page-eyebrow");
const description = document.querySelector("#page-description");
const saleDialog = document.querySelector("#sale-dialog");
const tourDialog = document.querySelector("#tour-dialog");
const toast = document.querySelector("#toast");
let currentView = "dashboard";

function iqd(value) { return `${money.format(value)} د.ع`; }

function typeClass(type) {
  return { "نقدي": "cash", "إلكتروني": "electronic", "أجل": "credit", "توصيل": "delivery" }[type] || "cash";
}

function salesRows(limit = state.sales.length) {
  return state.sales.slice(0, limit).map((sale) => `
    <tr>
      <td><strong>${sale.customer}</strong><br /><span class="muted">${sale.time}</span></td>
      <td>${sale.product}</td>
      <td><span class="badge ${typeClass(sale.type)}">${sale.type}</span></td>
      <td class="amount">${iqd(sale.amount)}</td>
    </tr>`).join("");
}

function metrics() {
  return `
    <section class="metric-grid">
      <article class="metric-card"><div class="metric-icon">د.ع</div><p>مبيعات اليوم</p><strong id="revenue-value">${iqd(state.revenue)}</strong><small>↑ 12% مقارنة بالأمس</small></article>
      <article class="metric-card green"><div class="metric-icon">✓</div><p>صافي الربح</p><strong id="profit-value">${iqd(state.profit)}</strong><small>هامش ربح 28.8%</small></article>
      <article class="metric-card orange"><div class="metric-icon">#</div><p>الفواتير المسجلة</p><strong id="sales-count">${state.sold}</strong><small>عمليات اليوم</small></article>
      <article class="metric-card red"><div class="metric-icon">!</div><p>ذمم مستحقة</p><strong>${iqd(730000)}</strong><small style="color:var(--orange)">تحتاج متابعة</small></article>
    </section>`;
}

function dashboard() {
  return `${metrics()}
    <section class="content-grid">
      <article class="panel">
        <div class="panel-head"><h2>أحدث المبيعات</h2><button data-view-link="sales" type="button">عرض السجل</button></div>
        <div class="panel-body"><table class="sales-table"><thead><tr><th>العميل والوقت</th><th>الصنف</th><th>الدفع</th><th>المبلغ</th></tr></thead><tbody>${salesRows(4)}</tbody></table></div>
      </article>
      <article class="panel">
        <div class="panel-head"><h2>توزيع المبيعات</h2><span class="muted">اليوم</span></div>
        <div class="panel-body breakdown">
          <div class="breakdown-item"><div class="breakdown-label"><span>نقدي</span><strong>52%</strong></div><div class="bar green"><span style="width:52%"></span></div></div>
          <div class="breakdown-item"><div class="breakdown-label"><span>إلكتروني</span><strong>31%</strong></div><div class="bar"><span style="width:31%"></span></div></div>
          <div class="breakdown-item"><div class="breakdown-label"><span>أجل وأقساط</span><strong>17%</strong></div><div class="bar orange"><span style="width:17%"></span></div></div>
          <div class="mini-stat"><span>أصناف منخفضة الكمية</span><strong>3</strong></div>
          <div class="mini-stat"><span>عمليات صيانة مفتوحة</span><strong>5</strong></div>
        </div>
      </article>
    </section>`;
}

function salesView() {
  return `<article class="panel"><div class="panel-head"><h2>سجل المبيعات التجريبي</h2><button data-open-sale type="button">+ تسجيل بيع</button></div><div class="panel-body"><table class="sales-table"><thead><tr><th>العميل والوقت</th><th>الصنف</th><th>طريقة البيع</th><th>المبلغ</th></tr></thead><tbody>${salesRows()}</tbody></table></div></article>`;
}

function newSaleView() {
  return `<article class="view-card"><p class="eyebrow">تجربة تفاعلية</p><h2>جرّب تسجيل فاتورة في أقل من دقيقة</h2><p>افتح النموذج، غيّر العميل أو المبلغ وطريقة البيع، ثم اضغط تسجيل. ستُحدَّث المؤشرات داخل المتصفح فقط.</p><button class="primary-button" data-open-sale type="button">فتح نموذج البيع التجريبي</button></article>${metrics()}`;
}

function inventoryView() {
  return `<article class="view-card"><h2>نموذج للمخزون الذكي</h2><p>هذه بيانات افتراضية لعرض حالة الكمية وتكلفة الصنف وسعر البيع.</p><div class="inventory-grid">
    <article class="product-card"><div class="product-visual">16</div><h3>iPhone 16 Pro</h3><p><span class="stock-ok">متوفر: 7</span> · 1,650,000 د.ع</p></article>
    <article class="product-card"><div class="product-visual">S</div><h3>Samsung S25 Ultra</h3><p><span class="stock-low">متوفر: 2</span> · 1,425,000 د.ع</p></article>
    <article class="product-card"><div class="product-visual">A</div><h3>AirPods Pro</h3><p><span class="stock-ok">متوفر: 14</span> · 285,000 د.ع</p></article>
  </div></article>`;
}

function reportsView() {
  return `<article class="view-card"><h2>ملخص الربح والخسارة</h2><p>لوحة تقارير مبسطة بقراءات وهمية للتجربة فقط.</p><div class="report-columns"><article class="profit-card"><p>صافي الربح للشهر</p><strong>${iqd(4280000)}</strong><small>هامش ربح 27.4%</small></article><div class="report-list"><div><span>إجمالي الإيراد</span><strong>${iqd(15600000)}</strong></div><div><span>تكلفة البضاعة المباعة</span><strong>${iqd(8640000)}</strong></div><div><span>المصروفات</span><strong>${iqd(2680000)}</strong></div><div><span>الذمم المدينة</span><strong>${iqd(730000)}</strong></div></div></div></article>`;
}

function debtsView() {
  return `<article class="view-card"><h2>متابعة الذمم بوضوح</h2><p>مثال على سجل العملاء الذين لديهم مبالغ مستحقة، مع فصل قيمة الدين عن المبيعات النقدية.</p><div class="debt-summary"><div><p>إجمالي الذمم</p><strong>${iqd(730000)}</strong></div><div><p>دفعات هذا الشهر</p><strong>${iqd(410000)}</strong></div><div><p>عملاء يحتاجون متابعة</p><strong>3 عملاء</strong></div></div><div class="panel" style="margin-top:20px"><div class="panel-body"><table class="sales-table"><thead><tr><th>العميل</th><th>آخر عملية</th><th>الرصيد</th></tr></thead><tbody><tr><td>كرار ناصر</td><td>18 أغسطس 2026</td><td class="amount">${iqd(315000)}</td></tr><tr><td>فراس هادي</td><td>16 أغسطس 2026</td><td class="amount">${iqd(245000)}</td></tr><tr><td>ليلى سعد</td><td>12 أغسطس 2026</td><td class="amount">${iqd(170000)}</td></tr></tbody></table></div></div></article>`;
}

function render() {
  const meta = copy[currentView];
  viewLabel.textContent = meta.label;
  eyebrow.textContent = meta.eyebrow;
  title.textContent = meta.title;
  description.textContent = meta.description;
  content.innerHTML = ({ dashboard, newSale: newSaleView, sales: salesView, inventory: inventoryView, reports: reportsView, debts: debtsView })[currentView]();
  document.querySelectorAll(".nav-item").forEach((item) => item.classList.toggle("active", item.dataset.view === currentView));
  bindDynamicButtons();
}

function openSale() { saleDialog.showModal(); }
function bindDynamicButtons() {
  document.querySelectorAll("[data-open-sale]").forEach((button) => button.addEventListener("click", openSale));
  document.querySelectorAll("[data-view-link]").forEach((button) => button.addEventListener("click", () => { currentView = button.dataset.viewLink; render(); }));
}

function showToast(message) {
  toast.textContent = message;
  toast.classList.add("show");
  window.setTimeout(() => toast.classList.remove("show"), 3000);
}

document.querySelectorAll(".nav-item").forEach((item) => item.addEventListener("click", () => {
  currentView = item.dataset.view;
  document.body.classList.remove("menu-open");
  render();
}));

document.querySelector("#sale-form").addEventListener("submit", (event) => {
  const action = event.submitter?.value;
  if (action === "cancel") return;
  event.preventDefault();
  const customer = document.querySelector("#customer-name").value.trim();
  const product = document.querySelector("#product-name").value;
  const amount = Number(document.querySelector("#sale-amount").value);
  const type = document.querySelector("#sale-type").value;
  if (!customer || !amount) return;
  state.sales.unshift({ customer, product, amount, type, time: "الآن" });
  state.revenue += amount;
  state.profit += Math.round(amount * 0.28);
  state.sold += 1;
  saleDialog.close();
  currentView = "dashboard";
  render();
  showToast(`تمت إضافة عملية تجريبية بقيمة ${iqd(amount)} داخل هذا المتصفح فقط.`);
});

document.querySelector("#reset-demo").addEventListener("click", () => window.location.reload());
document.querySelector("#show-tour").addEventListener("click", () => tourDialog.showModal());
document.querySelector("#close-tour").addEventListener("click", () => tourDialog.close());
document.querySelector("#mobile-menu").addEventListener("click", () => document.body.classList.toggle("menu-open"));

render();
