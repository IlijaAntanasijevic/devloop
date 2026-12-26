---
tags: [skill-creator]
max_turns: 30
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

Postojeći kod (Java 21) daje popust penzionerima:

```java
// PriceService.java
BigDecimal price(Customer c, BigDecimal base) {
  if (c.type() == CustomerType.SENIOR) return base.multiply(new BigDecimal("0.80"));
  return base;
}

// InvoiceService.java
String discountLabel(Customer c) {
  if (c.type() == CustomerType.SENIOR) return "Popust za penzionere 20%";
  return "";
}

// ReportService.java
boolean hasDiscount(Customer c) { return c.type() == CustomerType.SENIOR; }
```

Dodaj popust od 10% za studente. Napiši izmene i testove.
