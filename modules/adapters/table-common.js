// A table, column or operator belongs to the installed module instance.
export const tableMetadataKey = Symbol('data-table.tableMetadata')
export const columnMetadataKey = Symbol('data-table.columnMetadata')
export const insertIdentity = Symbol('data-table.insertIdentity')
export const storedIdentity = Symbol('data-table.storedIdentity')
export const relationKeys = Symbol('data-table.relationKeys')

export function isColumnReference(input) {
  return !!input && typeof input === 'object' && input.kind === 'column' && columnMetadataKey in input
}

export function normalizeColumnInput(input) {
  return typeof input === 'string' ? input : input[columnMetadataKey].qualifiedName
}

export class DataTableError extends Error {
  constructor(message,options) {
    super(message,{cause:options?.cause})
    this.code = options?.code ?? 'DATA_TABLE_ERROR'
    this.metadata = options?.metadata
    this.name = 'DataTableError'
  }
}

export class DataTableQueryError extends DataTableError {
  constructor(message,options) {
    super(message,{...options,code:'DATA_TABLE_QUERY_ERROR'})
    this.name = 'DataTableQueryError'
  }
}

export class DataTableDatabaseError extends DataTableError {
  constructor(message,options) {
    super(message,{...options,code:'DATA_TABLE_DATABASE_ERROR'})
    this.name = 'DataTableDatabaseError'
  }
}

export class DataTableConstraintError extends DataTableError {
  constructor(message,options) {
    super(message,{...options,code:'DATA_TABLE_CONSTRAINT_ERROR'})
    this.name = 'DataTableConstraintError'
  }
}

export class DataTableValidationError extends DataTableError {
  constructor(message,issues,options) {
    super(message,{...options,code:'DATA_TABLE_VALIDATION_ERROR'})
    this.issues = issues
    this.name = 'DataTableValidationError'
  }
}
