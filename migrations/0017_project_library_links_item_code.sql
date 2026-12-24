-- Migration 0017: Denormalize project_item_code into project_library_links
-- Additive and non-destructive: adds project_item_code to project_library_links and
-- backfills existing rows (materials, colorways, and POMs) from projects.payload_json
-- so where-used queries avoid reading and parsing full project JSON blobs.

ALTER TABLE project_library_links
  ADD COLUMN project_item_code TEXT NOT NULL DEFAULT '';

UPDATE project_library_links
SET project_item_code = COALESCE(
  CASE
    WHEN item_type = 'material' THEN (
      SELECT COALESCE(json_extract(m.value, '$.materialCode'), '')
      FROM projects p,
           json_each(
             CASE
               WHEN json_valid(p.payload_json) AND json_type(p.payload_json, '$.materials') = 'array'
               THEN json_extract(p.payload_json, '$.materials')
               ELSE '[]'
             END
           ) m
      WHERE p.id = project_library_links.project_id
        AND json_extract(m.value, '$.id') = project_library_links.project_item_id
      LIMIT 1
    )
    WHEN item_type = 'colorway' THEN (
      SELECT COALESCE(json_extract(c.value, '$.code'), '')
      FROM projects p,
           json_each(
             CASE
               WHEN json_valid(p.payload_json) AND json_type(p.payload_json, '$.colorways') = 'array'
               THEN json_extract(p.payload_json, '$.colorways')
               ELSE '[]'
             END
           ) c
      WHERE p.id = project_library_links.project_id
        AND json_extract(c.value, '$.id') = project_library_links.project_item_id
      LIMIT 1
    )
    WHEN item_type = 'pom' THEN (
      SELECT COALESCE(json_extract(pm.value, '$.pomCode'), '')
      FROM projects p,
           json_each(
             CASE
               WHEN json_valid(p.payload_json) AND json_type(p.payload_json, '$.pointsOfMeasure') = 'array'
               THEN json_extract(p.payload_json, '$.pointsOfMeasure')
               ELSE '[]'
             END
           ) pm
      WHERE p.id = project_library_links.project_id
        AND json_extract(pm.value, '$.id') = project_library_links.project_item_id
      LIMIT 1
    )
    ELSE ''
  END,
  ''
)
WHERE project_item_code = '';
