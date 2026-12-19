-- Include the empty category in the library size, but never list it.
CREATE TABLE meme_category_counts (
  category TEXT PRIMARY KEY NOT NULL,
  total INTEGER NOT NULL CHECK(total >= 0)
) WITHOUT ROWID;
-- statement
INSERT INTO meme_category_counts(category, total)
SELECT category, COUNT(*) FROM memes GROUP BY category;
-- statement
CREATE TRIGGER meme_counts_insert AFTER INSERT ON memes BEGIN
  INSERT INTO meme_category_counts(category, total) VALUES (new.category, 1)
  ON CONFLICT(category) DO UPDATE SET total = total + 1;
END;
-- statement
CREATE TRIGGER meme_counts_delete AFTER DELETE ON memes BEGIN
  UPDATE meme_category_counts SET total = total - 1 WHERE category = old.category;
  DELETE FROM meme_category_counts WHERE category = old.category AND total = 0;
END;
-- statement
CREATE TRIGGER meme_counts_update AFTER UPDATE OF category ON memes
WHEN old.category <> new.category BEGIN
  UPDATE meme_category_counts SET total = total - 1 WHERE category = old.category;
  DELETE FROM meme_category_counts WHERE category = old.category AND total = 0;
  INSERT INTO meme_category_counts(category, total) VALUES (new.category, 1)
  ON CONFLICT(category) DO UPDATE SET total = total + 1;
END;
