def sum_paid(rows):
    return sum(row["amount"] for row in rows if row["status"] == "paid")
