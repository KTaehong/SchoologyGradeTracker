# Feature Specification: Category Weight and Name Validation

**Feature Branch**: `001-category-weight-validation`

**Created**: 2026-12-06

**Status**: Draft

**Input**: User description: "When a student sets up a class, the category weights they type can add up to more than 100% or they can create two categories with the same name and the app lets them save it. The grade would come out wrong and confuse the student so I want the app to check weights and category names across the whole class. It should show a clear message next to the field while they type, and say how to fix it"

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Weights that add up to more than 100% are caught (Priority: P1)

A student is setting up a weighted class. They add categories such as Tests, Homework and Quizzes, and type a weight for each. If the weights in a grading period would add up to more than 100%, the app tells them right next to the weight field, while they type, and says how much too much it is and how to fix it. The student cannot save the category until the total is 100% or less.

**Why this priority**: A total over 100% silently skews the final grade. It is the main way a student ends up with a wrong grade, and it is the most common setup mistake.

**Independent Test**: Open a weighted class whose grading period has categories totalling 70%. Add a category and type 40. A message appears under the field saying the total would be 110%, that it is 10% over, and to lower this weight to 30 or less or lower another category. Saving is blocked. Change the field to 30 and the message goes away and saving works.

**Acceptance Scenarios**:

1. **Given** a grading period whose other categories total 70%, **When** the student types 40 as a new category's weight, **Then** a message beside the field says the total would be 110% and how to fix it, and the Save action is blocked.
2. **Given** that message is showing, **When** the student changes the weight to 30, **Then** the message disappears at once and the student can save.
3. **Given** a student is editing an existing category, **When** they raise its weight so the period total passes 100%, **Then** the same message appears. The category's own old weight is not counted twice.
4. **Given** the other categories total 70%, **When** the student types 25, **Then** no error appears, because 95% is allowed. The existing note about the other categories still shows.

---

### User Story 2 - Duplicate category names are caught (Priority: P2)

A student adds a category whose name matches another category in the same grading period, for example a second "Tests". The app tells them next to the name field, while they type, that the name is already used, and suggests a different name (for example "Tests 2" or "Unit Tests"). The student cannot save until the name is unique.

**Why this priority**: Two categories with one name are hard to tell apart on the grade screen and when importing, and they lead to double-counted or misplaced work. It matters less than a wrong total, so it comes second.

**Independent Test**: In a grading period that already has a "Tests" category, add a category and type "tests". A message beside the name field says the name is already used and suggests a different name. Saving is blocked. Change the name to "Quizzes" and the message goes away.

**Acceptance Scenarios**:

1. **Given** a grading period that has a category named "Tests", **When** the student types "Tests" as a new category's name, **Then** a message beside the name field says the name is taken and suggests changing it, and saving is blocked.
2. **Given** the same period, **When** the student types " tests " (different capitals or extra spaces), **Then** it is still treated as a duplicate.
3. **Given** a category named "Tests" in Quarter 1, **When** the student adds "Tests" to Quarter 2, **Then** no error appears, because each grading period has its own categories.
4. **Given** the student is editing the category "Tests" and does not change its name, **Then** it is not reported as a duplicate of itself.

---

### User Story 3 - Problems that already exist are visible (Priority: P3)

A student may already have a class whose categories add up to more than 100%, or share a name, from before this check existed or from data imported from Schoology. When they open one of those categories to edit it, the same messages show, so they can see what to fix. A problem in one category must not stop the student from fixing it by changing it, and must not stop them deleting a category.

**Why this priority**: It helps existing students, but new entries (Stories 1 and 2) prevent the problem from growing.

**Independent Test**: With a saved period totalling 120%, open one category. The message shows that the total is 120%. Lower the weight until the total is 100% or less and save. Deleting a category in the same period still works while the total is over 100%.

**Acceptance Scenarios**:

1. **Given** a period that already totals 120%, **When** the student opens one of its categories, **Then** the over-100% message shows next to the weight.
2. **Given** that same period, **When** the student deletes a category, **Then** deleting is not blocked.

---

### Edge Cases

- A class that is not weighted (points-based) has no category weights. The weight check does not apply, but the duplicate-name check still does.
- A category with an empty weight counts as zero toward the total, so an empty weight never triggers the over-100% message.
- Weights with decimals (for example 33.3 + 33.3 + 33.4) that total exactly 100% are allowed. Rounding must not cause a false "over 100%".
- Text that is not a number in the weight field keeps its existing message. The total check only runs once the weight is a valid number.
- Names that differ only by capital letters or leading and trailing spaces count as the same name.
- A weight that is negative or over 100 on its own keeps its existing message.
- The check works with no internet connection, because the gradebook works offline.
- Categories added on another device and received later through sync can still push a period over 100% or create a duplicate name. The next time the student opens a category in that period, Story 3 applies.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: While a student types a category weight, the system MUST compare the weight plus the weights of the other categories in the same grading period against 100%.
- **FR-002**: When that total is above 100%, the system MUST show a message beside the weight field that states the new total, how far over 100% it is, and how to fix it. The message MUST update as the student types.
- **FR-003**: The system MUST NOT let the student save a category whose weight makes its grading period total more than 100%.
- **FR-004**: A total of 100% or less MUST be allowed. A total below 100% MUST NOT be treated as an error.
- **FR-005**: While a student types a category name, the system MUST check it against the other categories in the same grading period, ignoring capitals and leading or trailing spaces.
- **FR-006**: When the name is already used, the system MUST show a message beside the name field that says so and suggests a different name. The message MUST update as the student types.
- **FR-007**: The system MUST NOT let the student save a category whose name duplicates another category in the same grading period.
- **FR-008**: When editing a category, the system MUST leave that category's own saved weight and name out of the comparison.
- **FR-009**: The same name in different grading periods or different classes MUST be allowed.
- **FR-010**: The weight check MUST apply only to weighted classes. The name check MUST apply to all classes.
- **FR-011**: The checks MUST work with no network connection and MUST NOT change how grades are calculated.
- **FR-012**: Existing saved data MUST NOT be changed or deleted by this feature. Deleting a category MUST never be blocked by these checks.
- **FR-013**: Messages MUST use plain words a student understands, say what is wrong, and say what to do.

### Key Entities *(include if feature involves data)*

- **Class**: A course the student tracks. It is either weighted (categories have percent weights) or points-based.
- **Grading period**: A part of a class, such as Quarter 1. It holds its own set of categories. The weight total and the name rule apply inside one grading period.
- **Category**: A named group of work, such as "Tests", with an optional percent weight.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A student sees the over-100% or duplicate-name message within 1 second of typing the value that causes it, with no extra tap.
- **SC-002**: In testing, 100% of attempts to save a category that would push a grading period over 100%, or that duplicates a name in the same period, are stopped before saving.
- **SC-003**: In testing, 100% of valid categories (total 100% or less, unique name) still save with no new message.
- **SC-004**: In a check with 2 people who did not build the app, both can fix a flagged weight or name using only the message text.
- **SC-005**: Every message names the specific value or name that is wrong and what to change.

## Assumptions

- "Across the whole class" means across all categories in the same grading period. Categories belong to a grading period, so weights in different periods are separate totals and names in different periods may repeat.
- Weights above 100% in total are blocked. Totals below 100% are allowed, because Schoology and the app already handle partial weights (present categories share the grade).
- Duplicate names are blocked, not only warned about.
- Exam or grading-period weights (the weights of Q1, Q2 and so on) are out of scope. This feature covers category weights and category names only.
- Assignment names are out of scope.
- The check runs in the add and edit category screen. Server-side enforcement and checks on imported data are out of scope, and imports keep their current behaviour.
- Students are on phones, possibly offline, and may be minors. The messages avoid jargon.
