// iPhone Models Database - Complete List
export const IPHONE_MODELS = [
  // iPhone 12 Series
  { id: "iphone-12", name: "iPhone 12", storage: ["64GB", "128GB", "256GB"] },
  { id: "iphone-12-mini", name: "iPhone 12 Mini", storage: ["64GB", "128GB", "256GB"] },
  { id: "iphone-12-pro", name: "iPhone 12 Pro", storage: ["128GB", "256GB", "512GB"] },
  { id: "iphone-12-pro-max", name: "iPhone 12 Pro Max", storage: ["128GB", "256GB", "512GB"] },

  // iPhone 13 Series
  { id: "iphone-13", name: "iPhone 13", storage: ["128GB", "256GB", "512GB"] },
  { id: "iphone-13-mini", name: "iPhone 13 Mini", storage: ["128GB", "256GB", "512GB"] },
  { id: "iphone-13-pro", name: "iPhone 13 Pro", storage: ["128GB", "256GB", "512GB", "1TB"] },
  { id: "iphone-13-pro-max", name: "iPhone 13 Pro Max", storage: ["128GB", "256GB", "512GB", "1TB"] },

  // iPhone SE (3rd Gen)
  { id: "iphone-se-3", name: "iPhone SE (الجيل الثالث)", storage: ["64GB", "128GB", "256GB"] },

  // iPhone 14 Series
  { id: "iphone-14", name: "iPhone 14", storage: ["128GB", "256GB", "512GB"] },
  { id: "iphone-14-plus", name: "iPhone 14 Plus", storage: ["128GB", "256GB", "512GB"] },
  { id: "iphone-14-pro", name: "iPhone 14 Pro", storage: ["128GB", "256GB", "512GB", "1TB"] },
  { id: "iphone-14-pro-max", name: "iPhone 14 Pro Max", storage: ["128GB", "256GB", "512GB", "1TB"] },

  // iPhone 15 Series
  { id: "iphone-15", name: "iPhone 15", storage: ["128GB", "256GB", "512GB"] },
  { id: "iphone-15-plus", name: "iPhone 15 Plus", storage: ["128GB", "256GB", "512GB"] },
  { id: "iphone-15-pro", name: "iPhone 15 Pro", storage: ["128GB", "256GB", "512GB", "1TB"] },
  { id: "iphone-15-pro-max", name: "iPhone 15 Pro Max", storage: ["128GB", "256GB", "512GB", "1TB"] },

  // iPhone 16 Series
  { id: "iphone-16", name: "iPhone 16", storage: ["128GB", "256GB", "512GB"] },
  { id: "iphone-16-plus", name: "iPhone 16 Plus", storage: ["128GB", "256GB", "512GB"] },
  { id: "iphone-16-pro", name: "iPhone 16 Pro", storage: ["128GB", "256GB", "512GB", "1TB"] },
  { id: "iphone-16-pro-max", name: "iPhone 16 Pro Max", storage: ["128GB", "256GB", "512GB", "1TB"] },

  // iPhone 16e (Budget Model)
  { id: "iphone-16e", name: "iPhone 16e", storage: ["64GB", "128GB", "256GB"] },

  // iPhone 17 Series (Upcoming)
  { id: "iphone-17", name: "iPhone 17", storage: ["128GB", "256GB", "512GB"] },
  { id: "iphone-17-pro", name: "iPhone 17 Pro", storage: ["128GB", "256GB", "512GB", "1TB"] },
  { id: "iphone-17-pro-max", name: "iPhone 17 Pro Max", storage: ["256GB", "512GB", "1TB"] },

  // iPhone 17 Air (New Thin Model)
  { id: "iphone-17-air", name: "iPhone 17 Air", storage: ["128GB", "256GB", "512GB"] },
];

export const IPHONE_COLORS = [
  "أسود",
  "أبيض",
  "أحمر",
  "أزرق",
  "أخضر",
  "أصفر",
  "برتقالي",
  "بنفسجي",
  "وردي",
  "ذهبي",
  "فضي",
  "رمادي",
  "تيتانيوم أسود",
  "تيتانيوم أبيض",
  "تيتانيوم أزرق",
  "تيتانيوم طبيعي",
  "أزرق سماوي",
  "أخضر زيتوني",
  "برتقالي داكن",
  "وردي فاتح",
];

export type IPhoneModel = typeof IPHONE_MODELS[number];
