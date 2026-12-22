// A packaging data file's text: the header row and one row. The header is the 15 columns of EPR's packaging data file,
// in its order: the backend refuses a file whose header is anything else. Of the row's values, only organisation_id is
// checked so far: it must be 6 digits. The upload journeys send it through the frontend; the API scan stores it as the
// uploaded file.
const HEADER =
  'organisation_id,subsidiary_id,organisation_size,submission_period,packaging_activity,packaging_type,' +
  'packaging_class,packaging_material,packaging_material_subtype,from_country,to_country,' +
  'packaging_material_weight,packaging_material_units,transitional_packaging_units,ram_rag_rating\r\n'
const row = (organisationId) =>
  `${organisationId},,L,2026-H1,SO,HH,P1,PL,,,,1000,,,\r\n`

export const PACKAGING_DATA_CSV = HEADER + row('100001')

const csvFile = (name, text) => ({
  name,
  mimeType: 'text/csv',
  buffer: Buffer.from(text)
})

export const PACKAGING_DATA_FILE = csvFile(
  'journey-test-packaging-data.csv',
  PACKAGING_DATA_CSV
)

// Files the backend refuses. The real API reads what is in them. The stub in compose.yml goes by their names alone
// (waste-submit-stubs, README, Files that fail validation), so a name and its content must say the same.

// Its first two columns are the wrong way round.
export const WRONG_COLUMNS_FILE = csvFile(
  'wrong-columns.csv',
  PACKAGING_DATA_CSV.replace(
    'organisation_id,subsidiary_id',
    'subsidiary_id,organisation_id'
  )
)

// The first row is right. The other two have an organisation_id that isn't 6 digits: 2 errors.
export const ORGANISATION_ID_ERRORS_FILE = csvFile(
  'organisation-id-errors.csv',
  HEADER + row('100001') + row('12345') + row('ABC123')
)
