/* Small synchronous adapter for MariaDB Connector/C on 64-bit macOS and Linux.
 * The private Blood service owns each handle. Copy inputs which the C driver
 * retains. Copy one column at a time into a caller-sized output slice. */
#include <mysql.h>
#include <errmsg.h>
#include <math.h>
#include <pthread.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#if MARIADB_PACKAGE_VERSION_ID < 30403
#error "MariaDB Connector/C 3.4.3 or later is required for TLS verification status"
#endif

enum { PM_NULL, PM_TEXT, PM_INT, PM_BOOL, PM_REAL, PM_BLOB };
enum { PM_INVALID = -1, PM_MEMORY = -2, PM_TLS = -3, PM_ARITY = -4,
       PM_COLUMNS = -5, PM_RESULT = -6, PM_CLOSED = -7, PM_SHAPE = -8 };

typedef struct {
    unsigned long length;
    my_bool is_null, truncated;
    unsigned char *bytes;
    int64_t integer;
    double real;
    signed char bit;
} Cell;

typedef struct {
    MYSQL *db;
    MYSQL_STMT *stmt;
    MYSQL_RES *meta;
    MYSQL_BIND *input, *output;
    Cell *params, *columns;
    uint32_t count, bound, fields;
    size_t bytes;
    int closed, fetching;
} Session;

static int32_t error_code(Session *s, unsigned int code) {
    switch (code) {
        case CR_SERVER_GONE_ERROR: case CR_SERVER_LOST: case CR_SERVER_LOST_EXTENDED:
        case CR_COMMANDS_OUT_OF_SYNC: case CR_MALFORMED_PACKET:
            s->closed = 1;
    }
    return code ? (int32_t)code : PM_RESULT;
}

static int32_t stmt_error(Session *s) {
    return error_code(s, mysql_stmt_errno(s->stmt));
}

/* No thread can initialise the library while another is opening its
 * first connection. A worker may borrow an existing handle without ever
 * calling mysql_init itself. Tie its connector state to the OS thread. */
static pthread_once_t once = PTHREAD_ONCE_INIT;
static pthread_key_t thread_key;
static int library_ready;

static void end_worker(void *unused) {
    (void)unused;
    mysql_thread_end();
}

static void init_library(void) {
    if (!mysql_library_init(0, NULL, NULL) && mysql_thread_safe() &&
        !pthread_key_create(&thread_key, end_worker)) library_ready = 1;
}

static int worker_ready(void) {
    if (pthread_once(&once, init_library) || !library_ready) return 0;
    if (pthread_getspecific(thread_key)) return 1;
    if (mysql_thread_init()) return 0;
    if (pthread_setspecific(thread_key, &library_ready)) {
        mysql_thread_end();
        return 0;
    }
    return 1;
}

uint32_t plasma_mysql_version(void) {
    return worker_ready() ? (uint32_t)mysql_get_client_version() : 0;
}

Session *plasma_mysql_create(void) {
    if (!worker_ready()) return NULL;
    Session *s = calloc(1, sizeof(*s));
    if (s && !(s->db = mysql_init(NULL))) { free(s); return NULL; }
    return s;
}

int32_t plasma_mysql_connect(Session *s, const char *host, uint32_t port, const char *user,
                            const char *password, const char *database, uint32_t timeout,
                            uint32_t local, const char *ca) {
    if (!port || port > 65535 || !timeout || timeout > 120 ||
        (local && strcmp(host, "127.0.0.1") != 0)) return PM_INVALID;
    if (!local && (!*ca || getenv("MARIADB_TLS_DISABLE_PEER_VERIFICATION"))) return PM_TLS;
    MYSQL *db = s->db;
    my_bool yes = 1, no = 0, verify = !local;
    unsigned int tcp = MYSQL_PROTOCOL_TCP, infile = 0;
    if (mysql_options(db, MYSQL_OPT_PROTOCOL, &tcp) ||
        mysql_options(db, MYSQL_OPT_CONNECT_TIMEOUT, &timeout) ||
        mysql_options(db, MYSQL_OPT_READ_TIMEOUT, &timeout) ||
        mysql_options(db, MYSQL_OPT_WRITE_TIMEOUT, &timeout) ||
        mysql_options(db, MYSQL_OPT_LOCAL_INFILE, &infile) ||
        mysql_options(db, MYSQL_OPT_RECONNECT, &no) ||
        mysql_options(db, MYSQL_REPORT_DATA_TRUNCATION, &yes) ||
        mysql_options(db, MYSQL_SET_CHARSET_NAME, "utf8mb4") ||
        mysql_options(db, MYSQL_OPT_SSL_ENFORCE, &yes) ||
        mysql_options(db, MYSQL_OPT_SSL_VERIFY_SERVER_CERT, &verify) ||
        (*ca && mysql_options(db, MYSQL_OPT_SSL_CA, ca)))
        return PM_INVALID;
    if (!mysql_real_connect(db, host, user, password, database, port, NULL, CLIENT_FOUND_ROWS))
        return error_code(s, mysql_errno(db));
    const char *cipher = mysql_get_ssl_cipher(db);
    if (!cipher || !*cipher) return PM_TLS;
    unsigned int status = MARIADB_TLS_VERIFY_ERROR;
    if (!local && (mariadb_get_infov(db, MARIADB_TLS_VERIFY_STATUS, &status) ||
                   status != MARIADB_TLS_VERIFY_OK)) return PM_TLS;
    return 0;
}

int32_t plasma_mysql_finish(Session *s) {
    if (s->meta) mysql_free_result(s->meta);
    if (s->stmt) {
        if (s->fetching && mysql_stmt_free_result(s->stmt)) s->closed = 1;
        if (mysql_stmt_close(s->stmt)) s->closed = 1;
    }
    for (uint32_t i = 0; i < s->bound; ++i) free(s->params[i].bytes);
    free(s->params); free(s->input);
    free(s->columns); free(s->output);
    s->stmt = NULL; s->meta = NULL;
    s->input = s->output = NULL;
    s->params = s->columns = NULL;
    s->bound = s->count = s->fields = 0;
    s->fetching = 0; s->bytes = 0;
    return s->closed ? PM_CLOSED : 0;
}

void plasma_mysql_close(Session *s) {
    (void)worker_ready();
    plasma_mysql_finish(s);
    mysql_close(s->db);
    free(s);
}

int32_t plasma_mysql_status(Session *s) {
    if (!worker_ready() || s->closed) return PM_CLOSED;
    return (s->db->server_status & SERVER_STATUS_IN_TRANS) ? 1 : 0;
}

/* Drop per-session variables, temporary tables and remaining server state
 * before returning a handle to another caller. Never reconnect here. */
int32_t plasma_mysql_reset(Session *s, const char *database) {
    if (s->closed || s->stmt) return PM_CLOSED;
    if (mysql_reset_connection(s->db) || mysql_select_db(s->db, database) ||
        mysql_set_character_set(s->db, "utf8mb4") || mysql_autocommit(s->db, 1)) {
        s->closed = 1;
        return PM_CLOSED;
    }
    return 0;
}

/* Used only for adapter-owned transaction commands without result sets. */
int32_t plasma_mysql_control(Session *s, const uint8_t *sql, size_t size) {
    if (s->closed || s->stmt) return PM_CLOSED;
    if (mysql_real_query(s->db, (const char *)sql, size)) return error_code(s, mysql_errno(s->db));
    if (mysql_field_count(s->db)) { s->closed = 1; return PM_RESULT; }
    return 0;
}

int32_t plasma_mysql_prepare(Session *s, const uint8_t *sql, size_t size, uint32_t count, uint32_t rows) {
    if (s->closed || s->stmt) return PM_CLOSED;
    if (!size || size > 65536 || count > 1024) return PM_INVALID;
    s->stmt = mysql_stmt_init(s->db);
    if (!s->stmt) return PM_MEMORY;
    if (mysql_stmt_prepare(s->stmt, (const char *)sql, size)) return stmt_error(s);
    if (mysql_stmt_param_count(s->stmt) != count) return PM_ARITY;
    if ((mysql_stmt_field_count(s->stmt) != 0) != (rows != 0)) return PM_SHAPE;
    if (!count) return 0;
    s->count = count;
    s->params = calloc(count, sizeof(Cell));
    s->input = calloc(count, sizeof(MYSQL_BIND));
    return s->params && s->input ? 0 : PM_MEMORY;
}

int32_t plasma_mysql_bind(Session *s, uint32_t kind, int64_t n, double real,
                         const uint8_t *data, size_t size) {
    if (s->bound >= s->count || size > 4194304 - s->bytes) return PM_INVALID;
    Cell *p = &s->params[s->bound];
    MYSQL_BIND *b = &s->input[s->bound];
    switch (kind) {
        case PM_NULL: b->buffer_type = MYSQL_TYPE_NULL; break;
        case PM_INT: p->integer = n; b->buffer_type = MYSQL_TYPE_LONGLONG; b->buffer = &p->integer; break;
        case PM_BOOL: p->bit = n != 0; b->buffer_type = MYSQL_TYPE_TINY; b->buffer = &p->bit; break;
        case PM_REAL:
            if (!isfinite(real)) return PM_INVALID;
            p->real = real; b->buffer_type = MYSQL_TYPE_DOUBLE; b->buffer = &p->real; break;
        case PM_TEXT: case PM_BLOB:
            p->bytes = malloc(size ? size : 1);
            if (!p->bytes) return PM_MEMORY;
            if (size) memcpy(p->bytes, data, size);
            b->buffer_type = kind == PM_BLOB ? MYSQL_TYPE_BLOB : MYSQL_TYPE_STRING;
            b->buffer = p->bytes;
            b->buffer_length = p->length = size;
            b->length = &p->length;
            s->bytes += size;
            break;
        default: return PM_INVALID;
    }
    s->bound++;
    return 0;
}

static uint32_t field_kind(const MYSQL_FIELD *f) {
    switch (f->type) {
        case MYSQL_TYPE_TINY: return f->length == 1 ? PM_BOOL : PM_INT;
        case MYSQL_TYPE_SHORT: case MYSQL_TYPE_LONG: case MYSQL_TYPE_LONGLONG:
        case MYSQL_TYPE_INT24: case MYSQL_TYPE_YEAR: return PM_INT;
        case MYSQL_TYPE_FLOAT: case MYSQL_TYPE_DOUBLE: return PM_REAL;
        case MYSQL_TYPE_GEOMETRY: case MYSQL_TYPE_BIT: return PM_BLOB;
        case MYSQL_TYPE_STRING: case MYSQL_TYPE_VAR_STRING: case MYSQL_TYPE_VARCHAR:
        case MYSQL_TYPE_BLOB: case MYSQL_TYPE_TINY_BLOB:
        case MYSQL_TYPE_MEDIUM_BLOB: case MYSQL_TYPE_LONG_BLOB:
            return f->charsetnr == 63 ? PM_BLOB : PM_TEXT;
        default: return PM_TEXT;
    }
}

int32_t plasma_mysql_run(Session *s) {
    if (!s->stmt || s->bound != s->count) return PM_ARITY;
    if (s->count && mysql_stmt_bind_param(s->stmt, s->input)) return stmt_error(s);
    if (mysql_stmt_execute(s->stmt)) return stmt_error(s);
    s->fields = mysql_stmt_field_count(s->stmt);
    if (!s->fields) return 0;
    s->fetching = 1;
    if (s->fields > 256) return PM_COLUMNS;
    s->meta = mysql_stmt_result_metadata(s->stmt);
    if (!s->meta || mysql_num_fields(s->meta) != s->fields) return PM_RESULT;
    s->columns = calloc(s->fields, sizeof(Cell));
    s->output = calloc(s->fields, sizeof(MYSQL_BIND));
    if (!s->columns || !s->output) return PM_MEMORY;
    for (uint32_t i = 0; i < s->fields; ++i) {
        Cell *cell = &s->columns[i];
        MYSQL_BIND *b = &s->output[i];
        uint32_t kind = field_kind(mysql_fetch_field_direct(s->meta, i));
        if (kind == PM_REAL) {
            b->buffer_type = MYSQL_TYPE_DOUBLE;
            b->buffer = &cell->real;
            b->buffer_length = sizeof(cell->real);
        } else {
            b->buffer_type = kind == PM_BLOB ? MYSQL_TYPE_BLOB : MYSQL_TYPE_STRING;
        }
        b->length = &cell->length;
        b->is_null = &cell->is_null;
        b->error = &cell->truncated;
    }
    if (mysql_stmt_bind_result(s->stmt, s->output)) return stmt_error(s);
    return 0;
}

uint64_t plasma_mysql_affected(Session *s) { return mysql_stmt_affected_rows(s->stmt); }
uint64_t plasma_mysql_insert_id(Session *s) { return mysql_stmt_insert_id(s->stmt); }
uint32_t plasma_mysql_fields(Session *s) { return s->fields; }

uint32_t plasma_mysql_kind(Session *s, uint32_t column) {
    if (column >= s->fields) return PM_NULL;
    return field_kind(mysql_fetch_field_direct(s->meta, column));
}

/* No store_result. The adapter checks lengths before allocating each value. */
int32_t plasma_mysql_fetch(Session *s) {
    int result = mysql_stmt_fetch(s->stmt);
    if (result == 0 || result == MYSQL_DATA_TRUNCATED) return 1;
    if (result == MYSQL_NO_DATA) return 0;
    return stmt_error(s);
}

double plasma_mysql_real(Session *s, uint32_t column) {
    return column < s->fields ? s->columns[column].real : 0.0;
}

int64_t plasma_mysql_size(Session *s, uint32_t column, uint32_t name) {
    if (column >= s->fields) return -2;
    if (name) return mysql_fetch_field_direct(s->meta, column)->name_length;
    Cell *cell = &s->columns[column];
    return cell->is_null ? -1 : (int64_t)cell->length;
}

int32_t plasma_mysql_copy(Session *s, uint32_t column, uint32_t name, uint8_t *dst, size_t capacity) {
    if (column >= s->fields || plasma_mysql_size(s, column, name) != (int64_t)capacity)
        return PM_RESULT;
    if (!capacity) return 0;
    if (name) {
        memcpy(dst, mysql_fetch_field_direct(s->meta, column)->name, capacity);
        return 0;
    }
    unsigned long length = 0;
    MYSQL_BIND target = {0};
    target.buffer_type = s->output[column].buffer_type;
    target.buffer = dst;
    target.buffer_length = capacity;
    target.length = &length;
    if (mysql_stmt_fetch_column(s->stmt, &target, column, 0)) return stmt_error(s);
    return length == capacity ? 0 : PM_RESULT;
}
