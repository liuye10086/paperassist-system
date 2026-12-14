"""Original row identities for immutable raw, prepared v1 and prepared v2 data."""
from openpyxl.utils.cell import column_index_from_string

from app.domain.datasets.contracts import rectangle


def source_rows(sheet):
    """Never infer quality exclusions from missing cells or a bounding rectangle."""
    active = getattr(sheet, 'active_source_rows', None)
    if active is not None:
        return tuple(active)
    area = getattr(sheet, 'data_range', None)
    if area is not None:
        start, end = rectangle(area)
        return range(start[0], end[0] + 1)
    last = max((cell.row for cell in sheet.cells if cell.value not in (None, '')), default=0)
    return range(2, last + 1)


def selected_cells(sheet, letters):
    """Index only the requested fields. Consumers iterate source_rows for exclusions and blanks."""
    columns = {letter: {} for letter in letters}
    by_index = {column_index_from_string(letter): values for letter, values in columns.items()}
    for cell in sheet.cells:
        target = by_index.get(cell.column)
        if target is not None:
            target[cell.row] = cell
    return columns
