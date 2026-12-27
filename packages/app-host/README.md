# @wendoo/app-host

Project management and project file storage for Wendoo apps.

Provides `ProjectStore` and `ProjectManager` for managing named projects in
IndexedDB. Each project contains a project file snapshot and app-specific data
blobs (brains, settings, etc.), and belongs to one project collection, a group
of projects named by an id. IndexedDB database names are scoped by a
configurable prefix to prevent collisions between apps on the same origin.

An app that has a screen without a project, such as a list of projects to choose
from, gives `ProjectManager` the option `allowsNoProject`. Without it a project is
always open: the manager opens the last one, or creates one.
