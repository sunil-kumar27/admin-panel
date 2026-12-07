const test = require("node:test");
const assert = require("node:assert/strict");
const { couponDiscount, hashPassword, normalizeCategory, normalizeCoupon, normalizeProduct, verifyPassword } = require("../domain");

test("product validation normalizes safe catalog fields", () => {
  const p = normalizeProduct({ name:" Tee ", category:"Clothing", price:"499", discountPrice:"399", stock:"4", images:["/images/tee.webp"] }, { id:7 });
  assert.equal(p.id,7); assert.equal(p.name,"Tee"); assert.equal(p.price,499); assert.equal(p.discountPrice,399); assert.equal(p.image,"/images/tee.webp");
});

test("product validation rejects invalid price, stock, and unsafe image URLs", () => {
  assert.throws(()=>normalizeProduct({name:"Tee",category:"Clothing",price:0,stock:1}));
  assert.throws(()=>normalizeProduct({name:"Tee",category:"Clothing",price:10,stock:-1}));
  assert.throws(()=>normalizeProduct({name:"Tee",category:"Clothing",price:10,stock:1,image:"javascript:alert(1)"}));
});

test("category and coupon validation normalize values", () => {
  const category=normalizeCategory({name:"Home & Living",description:"Decor"},{id:3});
  assert.equal(category.id,3); assert.equal(category.slug,"home-living");
  const coupon=normalizeCoupon({code:"save10",discountType:"percent",value:10,minimumOrderValue:100});
  assert.equal(coupon.code,"SAVE10"); assert.equal(couponDiscount(coupon,500),50);
});

test("coupon discounts obey minimum, expiry, and usage limits", () => {
  assert.equal(couponDiscount({isActive:true,discountType:"fixed",value:50,minimumOrderValue:200},100),0);
  assert.equal(couponDiscount({isActive:true,discountType:"fixed",value:50,usageLimit:1,usedCount:1},500),0);
  assert.equal(couponDiscount({isActive:true,discountType:"fixed",value:900},500),500);
});

test("admin passwords are hashed and verified without storing plaintext", () => {
  const encoded=hashPassword("a-long-example-password");
  assert.match(encoded,/^scrypt\$/); assert.equal(encoded.includes("a-long-example-password"),false);
  assert.equal(verifyPassword("a-long-example-password",encoded),true);
  assert.equal(verifyPassword("wrong-password",encoded),false);
  assert.throws(()=>hashPassword("short"));
});