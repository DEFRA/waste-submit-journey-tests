// A packaging data file's text: the header row and one row. The header is the 15 columns of EPR's packaging data file,
// in its order: the backend refuses a file whose header is anything else. The row's values aren't checked yet. The
// upload journeys send it through the frontend; the API scan stores it as the uploaded file.
export const PACKAGING_DATA_CSV =
  'organisation_id,subsidiary_id,organisation_size,submission_period,packaging_activity,packaging_type,' +
  'packaging_class,packaging_material,packaging_material_subtype,from_country,to_country,' +
  'packaging_material_weight,packaging_material_units,transitional_packaging_units,ram_rag_rating\r\n' +
  '100001,,L,2026-H1,SO,HH,P1,PL,,,,1000,,,\r\n'
