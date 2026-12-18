import { describe, expect, it } from 'vitest';
import { mount, rowsOf, rt, specFor } from './fixtures';

describe('readTable: ARIA tables and grids', () => {
  it('reads role=table / row / columnheader / cell', () => {
    mount(`<div id="t" role="table"><div role="rowgroup"><div role="row"><span role="columnheader">Name</span><span role="columnheader">Age</span></div></div>
      <div role="rowgroup"><div role="row"><span role="cell">Ann</span><span role="cell">31</span></div><div role="row"><span role="cell">Bo</span><span role="cell">22</span></div></div></div>`);
    const t = rowsOf('#t');
    expect(t.names).toEqual(['Name', 'Age']);
    expect(t.cells).toEqual([['Ann', '31'], ['Bo', '22']]);
  });

  it('excludes rows that belong to a nested grid', () => {
    mount(`<div id="t" role="grid"><div role="row"><span role="columnheader">A</span><span role="columnheader">B</span></div>
      <div role="row"><span role="gridcell">x</span><span role="gridcell"><div role="grid"><div role="row"><span role="gridcell">inner</span></div></div></span></div></div>`);
    const t = rowsOf('#t');
    expect(t.cells).toHaveLength(1);
    expect(t.cells[0]?.[0]).toBe('x');
  });

  it('positions cells by aria-colindex and expands aria-colspan', () => {
    mount(`<div id="t" role="grid"><div role="row"><span role="columnheader" aria-colindex="1">A</span><span role="columnheader" aria-colindex="2">B</span><span role="columnheader" aria-colindex="3">C</span></div>
      <div role="row"><span role="gridcell" aria-colindex="1">a</span><span role="gridcell" aria-colindex="3">c</span></div>
      <div role="row"><span role="gridcell" aria-colindex="1" aria-colspan="2">ab</span><span role="gridcell">c2</span></div></div>`);
    expect(rowsOf('#t').cells).toEqual([['a', '', 'c'], ['ab', 'ab', 'c2']]);
  });

  it('merges AG Grid pinned containers that share an aria-rowindex and reads col-id and row-id', () => {
    mount(`<div id="t" role="treegrid" aria-rowcount="50" class="ag-root">
      <div class="ag-header">
        <div class="ag-pinned-left-header"><div role="row" aria-rowindex="1"><div role="columnheader" aria-colindex="1" col-id="make">Make</div></div></div>
        <div class="ag-header-viewport"><div role="row" aria-rowindex="1"><div role="columnheader" aria-colindex="2" col-id="model">Model</div><div role="columnheader" aria-colindex="3" col-id="price">Price ▲</div></div>
          <div role="row" aria-rowindex="2" class="ag-header-row-floating-filter"><div role="gridcell">filter</div></div></div>
      </div>
      <div class="ag-pinned-left-cols-container"><div role="row" aria-rowindex="2" row-id="a1"><div role="gridcell" aria-colindex="1" col-id="make">Toyota</div></div>
        <div role="row" aria-rowindex="3" row-id="a2"><div role="gridcell" aria-colindex="1" col-id="make">Ford</div></div></div>
      <div class="ag-center-cols-container"><div role="row" aria-rowindex="3" row-id="a2"><div role="gridcell" aria-colindex="2" col-id="model">Mondeo</div><div role="gridcell" aria-colindex="3" col-id="price">$30,000</div></div>
        <div role="row" aria-rowindex="2" row-id="a1"><div role="gridcell" aria-colindex="2" col-id="model">Celica</div><div role="gridcell" aria-colindex="3" col-id="price">$35,000</div></div></div></div>`);
    const t = rowsOf('#t');
    expect(t.names).toEqual(['Make', 'Model', 'Price']);
    expect(t.keys).toEqual(['make', 'model', 'price']);
    expect(t.cells).toEqual([['Toyota', 'Celica', '$35,000'], ['Ford', 'Mondeo', '$30,000']]);
    expect(t.model.rows[0]?.attrs).toEqual({ 'row-id': 'a1' });
    expect(t.model.partial).toBe(true);
    const r = rt.run(document.getElementById('t') as Element, specFor({ type: 'cell', row: { by: 'attr', attr: 'row-id', value: 'a2' }, column: { name: 'Price', key: 'price' }, match: { op: 'number', cmp: 'eq', value: 30000 } }, { source: 'aria' }));
    expect(r.status).toBe('pass');
  });

  it('reads MUI DataGrid (data-field, data-id, aria-rowcount)', () => {
    mount(`<div id="t" role="grid" aria-rowcount="3" aria-colcount="2" class="MuiDataGrid-root">
      <div role="row" aria-rowindex="1"><div role="columnheader" data-field="name" aria-colindex="1"><div class="MuiDataGrid-columnHeaderTitle">Name</div><button aria-label="sort"></button></div><div role="columnheader" data-field="qty" aria-colindex="2">Qty</div></div>
      <div role="row" data-id="1" aria-rowindex="2"><div role="gridcell" data-field="name" aria-colindex="1">Apple</div><div role="gridcell" data-field="qty" aria-colindex="2">5</div></div>
      <div role="row" data-id="2" aria-rowindex="3"><div role="gridcell" data-field="name" aria-colindex="1">Pear</div><div role="gridcell" data-field="qty" aria-colindex="2">7</div></div></div>`);
    const t = rowsOf('#t');
    expect(t.names).toEqual(['Name', 'Qty']);
    expect(t.keys).toEqual(['name', 'qty']);
    expect(t.model.rows[1]?.attrs).toEqual({ 'data-id': '2' });
    expect(t.model.partial).toBe(false);
  });

  it('reads Angular Material CDK flex tables with mat-column classes', () => {
    mount(`<mat-table id="t" role="table" class="mat-table"><mat-header-row role="row"><mat-header-cell role="columnheader" class="mat-column-pos">No.</mat-header-cell><mat-header-cell role="columnheader" class="mat-column-sym">Symbol</mat-header-cell></mat-header-row>
      <mat-row role="row"><mat-cell role="cell" class="mat-column-pos">1</mat-cell><mat-cell role="cell" class="mat-column-sym">H</mat-cell></mat-row></mat-table>`);
    const t = rowsOf('#t');
    expect(t.names).toEqual(['No.', 'Symbol']);
    expect(t.keys).toEqual(['pos', 'sym']);
    expect(t.cells).toEqual([['1', 'H']]);
  });

  it('reads Angular Material native tables with cdk-column classes', () => {
    mount(`<table id="t" mat-table class="mat-table"><thead><tr><th class="cdk-column-name">Name</th><th class="cdk-column-w">Weight</th></tr></thead><tbody><tr><td class="cdk-column-name">He</td><td class="cdk-column-w">4</td></tr></tbody></table>`);
    expect(rowsOf('#t').keys).toEqual(['name', 'w']);
  });

  it('reads an Ant Design / PrimeNG split header table and skips the measure row', () => {
    mount(`<div class="ant-table"><div class="ant-table-header"><table><thead><tr><th>Name</th><th>Age</th></tr></thead></table></div>
      <div class="ant-table-body"><table id="t"><colgroup><col><col></colgroup><tbody>
        <tr aria-hidden="true" class="ant-table-measure-row"><td></td><td></td></tr>
        <tr><td>Ann</td><td>31</td></tr><tr><td>Bo</td><td>22</td></tr></tbody></table></div></div>`);
    const t = rowsOf('#t');
    expect(t.names).toEqual(['Name', 'Age']);
    expect(t.cells).toEqual([['Ann', '31'], ['Bo', '22']]);
    expect(t.model.headerless).toBe(false);
  });

  it('does not borrow a header table with a different column count', () => {
    mount(`<div><table><thead><tr><th>Only</th></tr></thead></table><table id="t"><tbody><tr><td>a</td><td>b</td></tr></tbody></table></div>`);
    expect(rowsOf('#t').model.headerless).toBe(true);
  });

  it('reads Bootstrap tables with row headers (th scope=row)', () => {
    mount(`<table id="t" class="table table-striped"><thead><tr><th scope="col">#</th><th scope="col">First</th></tr></thead><tbody><tr><th scope="row">1</th><td>Mark</td></tr><tr><th scope="row">2</th><td>Jacob</td></tr></tbody></table>`);
    const t = rowsOf('#t');
    expect(t.names).toEqual(['#', 'First']);
    expect(t.cells).toEqual([['1', 'Mark'], ['2', 'Jacob']]);
  });

  it('is pending while aria-busy or a progress bar shows', () => {
    mount(`<div id="t" role="grid" aria-busy="true"><div role="row"><span role="columnheader">A</span></div></div>`);
    expect(rt.run(document.getElementById('t') as Element, specFor({ type: 'rowCount', cmp: 'gt', value: 0 })).status).toBe('pending');
    mount(`<div id="t" role="grid"><div role="row"><span role="columnheader">A</span></div><div role="progressbar"></div></div>`);
    expect(rt.run(document.getElementById('t') as Element, specFor({ type: 'rowCount', cmp: 'gt', value: 0 })).status).toBe('pending');
  });

  it('does not count a "No rows" single-cell row', () => {
    mount(`<div id="t" role="grid"><div role="row"><span role="columnheader">A</span><span role="columnheader">B</span></div><div role="row"><span role="gridcell">No rows</span></div></div>`);
    expect(rowsOf('#t').cells).toEqual([]);
  });

  // Markup as AG Grid renders it today (read from its public demo): a group header row, a column header row with a
  // selection checkbox, and a row of floating filter inputs whose row class is "ag-header-row-filter".
  const AG_GRID_DEMO = `<div id="t" role="treegrid" aria-rowcount="53" class="ag-root">
    <div class="ag-header">
      <div role="row" aria-rowindex="1" class="ag-header-row ag-header-row-group"><div role="columnheader" class="ag-header-aria-cell"></div><div role="columnheader" class="ag-header-group-cell">Participant</div></div>
      <div role="row" aria-rowindex="2" class="ag-header-row ag-header-row-column">
        <div role="columnheader" aria-colindex="1" col-id="select" class="ag-header-cell"><input type="checkbox" aria-label="Column with Header Selection"></div>
        <div role="columnheader" aria-colindex="2" col-id="name" class="ag-header-cell">Name</div>
      </div>
      <div role="row" aria-rowindex="3" class="ag-header-row ag-header-row-filter">
        <div role="gridcell" aria-colindex="1" class="ag-header-cell ag-floating-filter"></div>
        <div role="gridcell" aria-colindex="2" class="ag-header-cell ag-floating-filter"><input type="text" aria-label="Name Filter Input"></div>
      </div>
    </div>
    <div class="ag-body"><div role="row" aria-rowindex="4" row-id="0" class="ag-row"><div role="gridcell" aria-colindex="1" col-id="select"><input type="checkbox"></div><div role="gridcell" aria-colindex="2" col-id="name">Tony Smith</div></div>
      <div role="row" aria-rowindex="5" row-id="1" class="ag-row"><div role="gridcell" aria-colindex="1" col-id="select"><input type="checkbox" checked></div><div role="gridcell" aria-colindex="2" col-id="name">Amelia Brock</div></div></div></div>`;

  it('does not count a row of floating filter inputs as data, and subtracts it from aria-rowcount', () => {
    mount(AG_GRID_DEMO);
    const t = rowsOf('#t');
    expect(t.cells.map((r) => r[1])).toEqual(['Tony Smith', 'Amelia Brock']);
    // 53 declared = 3 header rows (group, column, filter) + 50 data rows
    expect(rt.run(document.getElementById('t') as Element, specFor({ type: 'rowCount', cmp: 'eq', value: 50 }, { source: 'aria' })).status).toBe('pass');
  });

  it('gives a selection checkbox column no name, and reads a checkbox in a data cell as true or false', () => {
    mount(AG_GRID_DEMO);
    const t = rowsOf('#t');
    expect(t.names).toEqual(['', 'Name']);
    expect(t.cells.map((r) => r[0])).toEqual(['false', 'true']);
  });

  it('finds a row by a column that has no header text, through its key', () => {
    mount(AG_GRID_DEMO);
    const spec = specFor({ type: 'cell', row: { by: 'cell', column: { name: 'Name', key: 'name' }, value: 'Amelia Brock' }, column: { name: '', key: 'select' }, match: { op: 'equals', value: 'true' } }, { source: 'aria', columns: [{ name: '', key: 'select' }, { name: 'Name', key: 'name' }] });
    expect(rt.run(document.getElementById('t') as Element, spec).status).toBe('pass');
  });
});
