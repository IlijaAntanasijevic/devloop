---
tags: [skill-creator]
max_turns: 30
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

The existing code (Java 21) gives seniors a discount:

```java
// PriceService.java
BigDecimal price(Customer c, BigDecimal base) {
  if (c.type() == CustomerType.SENIOR) return base.multiply(new BigDecimal("0.80"));
  return base;
}

// InvoiceService.java
String discountLabel(Customer c) {
  if (c.type() == CustomerType.SENIOR) return "Senior discount 20%";
  return "";
}

// ReportService.java
boolean hasDiscount(Customer c) { return c.type() == CustomerType.SENIOR; }
```

Add a 10% discount for students. Write the changes and the tests.
