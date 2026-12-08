# i410 screenshot: progress report print preview (fake data)

`ShopFlow_i410_progress_report_print_preview_v1.png`: page 1 of 1 of the printed progress report, US Letter, 14 mm margins (the app's `@page`), rendered at 150 dpi from Chromium's print-to-PDF of the app in print media. Taken from PR #105 head `172c1d1` (base `release12/ready-dec` = `93763af`).

**Fake data only:** the test harness's invented student "Ada Tester" in "Test Engineering 1" (`seedFakeData`). The ratings are made up and the comment is fake. The skill names and descriptions are the program's Draft 3 skills (no student data).

What it shows:
- Each rated Draft 3 skill has **Now (Level)** and **Next (Level)** lines, in smaller text than the skill name.
- **Shop & Electrical Safety** (Advanced): a Now line and no Next line.
- **Fake Old Skill (not in Draft 3)**: an unknown name, so only its level and trend, with no description lines.
- **Next steps**: the three lowest skills, each with the next level's Draft 3 description.

Also checked, not pictured: a fake student rated on all 46 skills prints on 4 pages, and every page break falls between skill blocks.
