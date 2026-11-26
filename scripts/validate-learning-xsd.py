"""Validate committed scores with the official MusicXML 4.0 schema.

Usage: python3 scripts/validate-learning-xsd.py /path/to/musicxml-v4.0/schema
Requires lxml. The schema directory must contain musicxml.xsd, xml.xsd and
xlink.xsd from https://github.com/w3c/musicxml/tree/v4.0/schema .
No downloads, remote entity resolution, or score modifications are performed.
"""
from pathlib import Path
import sys
from lxml import etree

schema_dir = Path(sys.argv[1]).resolve()


class LocalSchema(etree.Resolver):
    def resolve(self, url, pubid, context):
        name = url.rsplit("/", 1)[-1]
        if name in ("xml.xsd", "xlink.xsd"):
            return self.resolve_filename(str(schema_dir / name), context)
        return None


parser = etree.XMLParser(no_network=True, resolve_entities=False)
parser.resolvers.add(LocalSchema())
schema = etree.XMLSchema(etree.parse(str(schema_dir / "musicxml.xsd"), parser))
root = Path(__file__).resolve().parent.parent
for score in sorted((root / "public/scores/learning").glob("*.musicxml")):
    schema.assertValid(etree.parse(str(score), parser))
    print(f"{score.name}: MusicXML 4.0 válido")
