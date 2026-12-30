# Joining SQLite tables

Generate the app with `plasma new desk --sqlite`. Inspect each table once and pass the metadata to `Select.compile`. A column pair names the output first and then the source. Qualify columns shared by multiple tables. A left join keeps teams without matching jobs. Keeping the score check inside `on` makes this work even when a team has only low scores.

```blood
fn scores(mut db: plasma.sqlite.Database, teams: plasma.sqlite.TableInfo,
    work: plasma.sqlite.TableInfo, minimum: i64)
    -> Result<Vec<plasma.sqlite.Row>, str> needs { std.sys.Fs, std.sys.Clock } {
    let query = plasma.sqlite.Select {
        columns: [("team", "teams.name"), ("job", "work.label")],
        joins: [plasma.sqlite.Join {
            table: work.clone(), kind: .Left,
            on: .And([.Columns("teams.id", .Eq, "work.team"), .Test("work.score", .Gte(.Int(minimum)))]),
        }],
        order_by: [("team", .Asc), ("work.id", .Asc)],
    }
    db.select_sql(query.compile(teams)?)
}
```

Use `filter` after joining, `group_by` and `having` for groups, and `distinct` to collapse duplicate results. Pages default to 200 rows with a limit of 1,000. Order by a unique tie-breaker to make pages stable. The compiler checks the visible columns at each join, limits joins to 16 distinct additional tables and rejects repeated tables, unknown columns and duplicate output names. The driver implements right joins using left joins. A right join after earlier joins keeps their combined result as a subquery.

## SQL fragments

Use `Sql.template(["SELECT id FROM work WHERE label = ", ""], [.Bind(.Text(label.clone()))])` for custom SQL. The result carries separate text and positional bindings for `db.select_sql` or `db.execute_sql`. Use `.List` for a parenthesised, non-empty list and `.Fragment` to nest an existing expression. Bindings stay in their order of appearance, including inside lists.

Only application code should supply SQL segments or `Sql.raw` text. Pass user input through `.Bind`. The template builder limits text to 1 MiB, bindings to 32,766 and nesting to 32 levels. The driver can impose lower limits. Use explicit SQL for self joins and computed projections.

See [filtered writes](FILTERED-WRITES.md) and [table hooks](RECORDS.md). Run `python -B tests/expressions.py` to compile the example and compare the results with the pinned SQLite driver.
